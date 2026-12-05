import type { MaybeRefOrGetter } from 'vue'

import type { CharacterChatDraft, ChatDraftHandover } from '../../shared/eventa'

import { defineInvokeHandler } from '@moeru/eventa'
import { getElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useNimiPartnerChatStore } from '@proj-airi/stage-ui/stores/nimi-partner-chat'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { until } from '@vueuse/core'
import { onMounted, onScopeDispose, toValue } from 'vue'

import { electronChatWindowCollectDraft, electronChatWindowDraftOffered, electronChatWindowDraftSettled, electronChatWindowTakeDraft } from '../../shared/eventa'

/** The composer of a chat window, as `InteractiveArea` exposes it. */
interface DraftComposer {
  snapshotDraft: () => Promise<CharacterChatDraft | undefined>
  restoreDraft: (draft: CharacterChatDraft) => Promise<boolean>
}

/**
 * Takes this chat window's part in a chat mode switch, which the main process
 * runs as one transaction.
 *
 * - A switch that closes this window first collects the composer's draft
 *   through {@link electronChatWindowCollectDraft}.
 * - A switch that opens this window waits until the page has mounted, taken
 *   the draft and reported the result. Only then does it close the previous
 *   window, so a draft that fails to restore stays where it was.
 * - A switch to a window that is already open offers the draft through
 *   {@link electronChatWindowDraftOffered}, and the page takes it the same way.
 *
 * Outside a switch the main process has no draft for this window and ignores
 * the report.
 */
export function useChatDraftHandover(composer: MaybeRefOrGetter<DraftComposer | null | undefined>) {
  const takeDraft = useElectronEventaInvoke(electronChatWindowTakeDraft)
  const settleDraft = useElectronEventaInvoke(electronChatWindowDraftSettled)

  const partners = useNimiPartnersStore()
  const chat = useNimiPartnerChatStore()

  async function collect(): Promise<ChatDraftHandover | undefined> {
    if (partners.partnerMode)
      return { partnerBinding: partners.binding, text: chat.draft }
    return toValue(composer)?.snapshotDraft()
  }

  async function restore(draft: ChatDraftHandover) {
    if (!('partnerBinding' in draft))
      return !partners.partnerMode && (await toValue(composer)?.restoreDraft(draft) ?? false)
    if (!partners.partnerMode || partners.binding !== draft.partnerBinding)
      return false
    if (!draft.text) {
      chat.draft = ''
      return true
    }
    // A newly opened window must resolve the binding in its own Runtime session.
    await until(() => partners.selected?.agentBinding).toBe(draft.partnerBinding, { timeout: 5000 })
    if (partners.selected?.agentBinding !== draft.partnerBinding)
      return false
    chat.draft = draft.text
    return true
  }

  // Registered during setup, so a switch that starts as soon as the page
  // shows can already collect from it.
  onScopeDispose(defineInvokeHandler(getElectronEventaContext(), electronChatWindowCollectDraft, collect))

  let receiving = Promise.resolve()

  /** Takes the draft and reports the result. A call waits for the one before it, so each has a take and a report of its own. */
  function receiveDraft() {
    receiving = receiving
      .then(async () => {
        const draft = await takeDraft()
        const restored = !draft || await restore(draft)
        await settleDraft({ restored })
      })
      // The switch gives up on a window that reports nothing, so a failed call only needs a record.
      .catch(error => console.error('[chat-window] Failed to take the draft of a mode switch:', error))
    return receiving
  }

  let stopOffers: (() => void) | undefined
  onScopeDispose(() => stopOffers?.())

  onMounted(() => {
    void receiveDraft()
    // An offer counts only once the composer exists. An offer before that belongs to a switch that opened this page,
    // and the call above takes its draft.
    stopOffers = getElectronEventaContext().on(electronChatWindowDraftOffered, () => void receiveDraft())
  })

  return { collect, restore }
}
