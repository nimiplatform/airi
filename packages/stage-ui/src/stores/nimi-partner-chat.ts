import type { AgentPendingSubmission } from '@nimiplatform/kit/features/chat/headless'

import { agentSubmissionRejection, reconcileAgentSubmission } from '@nimiplatform/kit/features/chat/headless'
import { defineStore, storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { openPartnerDraft } from '../libs/nimi-partner-draft'
import { isRevokedNimiSnapshot, nimiRevoked, nimiSignedOut, nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnersStore } from './nimi-partners'

/** A partner draft can move between windows. Each window gets its own agent handle. */
export interface PartnerChatDraft {
  partnerBinding: string
  conversationAnchorId: string
  text: string
  submission?: Pick<AgentPendingSubmission, 'requestId'> & {
    /** The same message text now belongs to a new draft. Delivery of the original must leave it intact. */
    edited?: true
  }
}

/** Each chat window owns its Runtime conversation and unsent text across layout changes. */
export const useNimiPartnerChatStore = defineStore('nimi-partner-chat', () => {
  const partners = useNimiPartnersStore()
  const { binding, selected, session, state } = storeToRefs(partners)
  const draft = ref('')
  const pendingRequest = shallowRef<string>()
  const revision = ref(0)
  const writer = ref(0)
  const composing = ref(false)
  type Editor = ReturnType<typeof openPartnerDraft>
  const editor = shallowRef<Editor>()
  const restoring = ref(false)
  const saving = computed(() => editor.value?.status.value === 'saving')
  const unsaved = computed(() => editor.value?.status.value === 'unsaved')
  const closing = new Map<string, Promise<void>>()
  let applying = false
  let lastAnchor: string | undefined

  function detach() {
    const owner = editor.value
    if (!owner)
      return
    editor.value = undefined
    restoring.value = false
    const done = owner.close().finally(() => {
      if (closing.get(owner.anchor) === done)
        closing.delete(owner.anchor)
    })
    closing.set(owner.anchor, done)
  }
  onScopeDispose(detach)
  // Edits release the draft from the request. Keep its ID for explicit retries.
  const submission = shallowRef<PartnerChatDraft['submission'] & { text: string, conversationAnchorId: string }>()
  watch(draft, () => {
    if (applying)
      return
    const owner = editor.value
    if (owner && submission.value && submission.value.conversationAnchorId !== owner.anchor) {
      // Keep the previous chat's request visible for an explicit new send.
      // Its text stays in the previous chat's storage.
      if (draft.value.trim() === submission.value.text)
        return
      submission.value = undefined
    }
    if (submission.value && !submission.value.edited)
      submission.value = { ...submission.value, edited: true }
    owner?.edit(draft.value)
  }, { flush: 'sync' })
  const matching = computed(() => submission.value?.text === draft.value.trim() ? submission.value : undefined)
  watch([draft, composing, pendingRequest, submission], () => {
    if (!applying)
      revision.value++
  }, { flush: 'sync' })
  const identity = computed(() => {
    if (nimiRevoked.value || nimiSignedOut.value || isRevokedNimiSnapshot(nimiSnapshot.value))
      return undefined
    return nimiSnapshot.value?.identity.status === 'signed-in' ? nimiSnapshot.value.identity.viewKey : undefined
  })
  watch([binding, identity], () => {
    detach()
    lastAnchor = undefined
    writer.value++
    revision.value++
    composing.value = false
    draft.value = ''
    pendingRequest.value = undefined
    submission.value = undefined
  }, { flush: 'sync' })

  watch([session, selected], ([current, partner], [previous]) => {
    // Refreshing references replaces the selected object while a send can still be pending.
    if (current !== previous)
      pendingRequest.value = undefined
    if (current && partner)
      void current.selectReference(partner.agentHandle)
    else if (current?.getState().selectedReference)
      void current.clearSelection()
  }, { immediate: true, flush: 'sync' })

  async function loadDraft(owner: Editor, retry = false) {
    restoring.value = true
    const at = revision.value
    try {
      if (!await (retry ? owner.store.retry() : owner.store.ready) || editor.value !== owner)
        return
      const request = owner.pending
      const reference = state.value?.selectedReference
      const current = () => editor.value === owner && !owner.scope.signal.aborted
        && state.value?.conversationAnchorId === owner.anchor
      if (request && reference && request.conversationAnchorId === owner.anchor) {
        const admitted = await reconcileAgentSubmission({
          conversation: owner.scope.client.conversation,
          agentHandle: reference.agentHandle,
          submission: request,
          sendIfMissing: false,
          isCurrent: current,
        }).catch(() => false)
        if (admitted && current())
          await owner.store.acknowledge(request.requestId)
      }
      if (!current())
        return
      // A request owns the text Kit removed on send. A separate draft,
      // including a repeat of those words, belongs to the next message.
      const pending = owner.pending
      applying = true
      if (pending) {
        submission.value = {
          requestId: pending.requestId,
          conversationAnchorId: pending.conversationAnchorId,
          text: pending.text,
          edited: owner.text || revision.value !== at ? true : undefined,
        }
      }
      else if (owner.text || submission.value?.conversationAnchorId === owner.anchor) {
        submission.value = undefined
      }
      if (revision.value === at && (!submission.value || submission.value.conversationAnchorId === owner.anchor))
        draft.value = owner.text || pending?.text || ''
    }
    finally {
      applying = false
      if (editor.value === owner)
        restoring.value = false
    }
  }

  const anchor = computed(() => state.value?.status === 'ready'
    && state.value.selectedReference?.agentBinding === binding.value
    ? state.value.conversationAnchorId
    : undefined)
  watch([session, anchor], ([current, id]) => {
    const scope = partners.scope
    if (!current || !scope || scope.signal.aborted) {
      detach()
      return
    }
    if (!id || !identity.value || (editor.value?.scope === scope && editor.value.anchor === id))
      return
    detach()
    if (lastAnchor && id !== lastAnchor) {
      writer.value++
      revision.value++
      composing.value = false
      pendingRequest.value = undefined
      if (!matching.value)
        draft.value = ''
    }
    lastAnchor = id
    const initial = submission.value && (submission.value.conversationAnchorId !== id || !submission.value.edited)
      ? ''
      : draft.value
    const owner = openPartnerDraft(scope, binding.value, id, initial, closing.get(id))
    editor.value = owner
    void loadDraft(owner)
  }, { immediate: true, flush: 'sync' })

  function retrySave() {
    if (editor.value && !restoring.value)
      return loadDraft(editor.value, true)
  }

  // Removing a textarea during composition can emit a final input event.
  // Each listener belongs to the editor that received the keystrokes.
  const inputEvents = computed(() => {
    const owner = writer.value
    return {
      'onUpdate:modelValue': (value: string) => {
        if (owner === writer.value)
          draft.value = value
      },
      'onCompositionstart': () => {
        if (owner === writer.value)
          composing.value = true
      },
      'onCompositionend': () => {
        if (owner === writer.value)
          composing.value = false
      },
    }
  })

  function collectDraft(): PartnerChatDraft {
    if (composing.value)
      throw new Error('The chat window is composing text.')
    const text = draft.value
    const conversationAnchorId = matching.value?.conversationAnchorId ?? lastAnchor
    if (!conversationAnchorId || restoring.value)
      throw new Error('Wait for the conversation to open before you move this draft.')
    const result: PartnerChatDraft = { partnerBinding: binding.value, conversationAnchorId, text }
    if (matching.value) {
      const { requestId, edited } = matching.value
      result.submission = { requestId, ...(edited && { edited }) }
    }
    return result
  }

  async function restoreDraft(incoming: PartnerChatDraft, expected: number) {
    const active = session.value
    const owner = editor.value
    const { conversationAnchorId } = incoming
    const current = () => revision.value === expected && !pendingRequest.value && !composing.value
      && binding.value === incoming.partnerBinding && session.value === active
      && editor.value === owner && anchor.value === conversationAnchorId
    if (!owner || owner.anchor !== conversationAnchorId || restoring.value || unsaved.value || !current())
      return false
    const receipt = incoming.submission
    let text = incoming.text
    let pending: typeof submission.value
    if (receipt) {
      const scope = partners.scope
      const reference = state.value?.selectedReference
      if (!scope || !reference || !text.trim() || !receipt.requestId || reference.agentBinding !== binding.value
        || state.value?.conversationAnchorId !== conversationAnchorId) {
        return false
      }

      const { requestId, edited } = receipt
      const request = { requestId, conversationAnchorId, text: text.trim() }
      // A bounded snapshot can confirm a send. A missing turn keeps the
      // same request ID for the next explicit send.
      const admitted = await reconcileAgentSubmission({
        conversation: scope.client.conversation,
        agentHandle: reference.agentHandle,
        submission: { ...request, artifactIds: [] },
        sendIfMissing: false,
        isCurrent: current,
      }).catch(() => false)
      if (!current() || state.value?.conversationAnchorId !== conversationAnchorId)
        return false
      if (!admitted)
        pending = { ...request, edited }
      else if (!edited)
        text = ''
    }
    if (receipt && owner.pending && owner.pending.requestId !== receipt.requestId)
      return false
    draft.value = text
    submission.value = pending
    if (receipt) {
      if (pending && !owner.pending) {
        await owner.store.prepare({
          requestId: pending.requestId,
          conversationAnchorId: pending.conversationAnchorId,
          text: pending.text,
          artifactIds: [],
        }, { preserveDraft: pending.edited })
      }
      else if (!pending) {
        await owner.store.acknowledge(receipt.requestId)
      }
    }
    return true
  }

  const sending = computed(() => !!pendingRequest.value)
  const previousChat = computed(() => Boolean(matching.value
    && state.value?.status === 'ready' && state.value.conversationAnchorId !== matching.value.conversationAnchorId))
  const needsChoice = computed(() => Boolean(matching.value?.edited && state.value?.status === 'ready' && !previousChat.value))
  const ready = computed(() => state.value?.status === 'ready'
    && state.value.selectedReference?.agentBinding === binding.value
    && editor.value?.anchor === anchor.value && !restoring.value && !unsaved.value
    && !state.value.activeTurnId && !sending.value && !composing.value && !!draft.value.trim())
  const canSend = computed(() => ready.value && !previousChat.value && !needsChoice.value)
  const canRetry = computed(() => ready.value && needsChoice.value)
  const canSendAsNew = computed(() => ready.value && (previousChat.value || needsChoice.value))

  async function send() {
    if (canSend.value)
      await submit(matching.value)
  }

  async function retry() {
    if (canRetry.value)
      await submit(matching.value)
  }

  async function sendAsNew() {
    if (canSendAsNew.value)
      await submit()
  }

  async function submit(original?: typeof submission.value) {
    const current = session.value
    const owner = editor.value
    if (!current || !owner)
      return
    const text = draft.value.trim()
    const prior = submission.value
    submission.value = original ?? { requestId: crypto.randomUUID(), conversationAnchorId: owner.anchor, text }
    const { requestId } = submission.value
    pendingRequest.value = requestId
    const sent = revision.value
    const active = () => current === session.value && pendingRequest.value === requestId && editor.value === owner
    let dispatched = false
    try {
      if (!original && owner.pending)
        await owner.store.acknowledge(owner.pending.requestId)
      if (!active())
        return
      if (!owner.pending) {
        await owner.store.prepare({
          requestId,
          conversationAnchorId: owner.anchor,
          text,
          artifactIds: [],
        }, { preserveDraft: original?.edited, signal: original ? undefined : owner.signal })
      }
      if (!active() || owner.scope.signal.aborted || owner.pending?.requestId !== requestId || anchor.value !== owner.anchor)
        return
      dispatched = true
      await current.send({ requestId, parts: [{ kind: 'text', text }] })
      if (active()) {
        if (!original?.edited && revision.value === sent)
          draft.value = ''
        submission.value = undefined
        await owner.store.acknowledge(requestId)
      }
    }
    catch (error) {
      if (!active())
        return
      if (!dispatched) {
        submission.value = prior
      }
      else if (!original && agentSubmissionRejection(error)) {
        submission.value = undefined
        await owner.store.acknowledge(requestId)
      }
    }
    finally {
      if (current === session.value && pendingRequest.value === requestId)
        pendingRequest.value = undefined
    }
  }

  async function interrupt() {
    try {
      await session.value?.interrupt()
    }
    catch {
      // Kit publishes the interrupt error through the same action state as send.
    }
  }

  return { draft, revision, writer, inputEvents, sending, restoring, saving, unsaved, retrySave, previousChat, needsChoice, canSend, send, canRetry, retry, canSendAsNew, sendAsNew, interrupt, collectDraft, restoreDraft }
})
