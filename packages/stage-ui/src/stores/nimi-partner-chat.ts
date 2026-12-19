import type { AgentPendingSubmission } from '@nimiplatform/kit/features/chat/headless'

import { reconcileAgentSubmission } from '@nimiplatform/kit/features/chat/headless'
import { defineStore, storeToRefs } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnersStore } from './nimi-partners'

/** A partner draft can move between windows. Each window gets its own agent handle. */
export interface PartnerChatDraft {
  partnerBinding: string
  text: string
  submission?: Pick<AgentPendingSubmission, 'requestId' | 'conversationAnchorId'> & {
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
  // Edits release the draft from the request. Keep its ID for explicit retries.
  const submission = shallowRef<PartnerChatDraft['submission'] & { text: string }>()
  watch(draft, () => {
    if (submission.value && !submission.value.edited)
      submission.value = { ...submission.value, edited: true }
  }, { flush: 'sync' })
  const matching = computed(() => submission.value?.text === draft.value.trim() ? submission.value : undefined)
  watch([draft, composing, pendingRequest, submission], () => {
    revision.value++
  }, { flush: 'sync' })
  const identity = computed(() => nimiSnapshot.value?.identity.status === 'signed-in' ? nimiSnapshot.value.identity.viewKey : undefined)
  watch([binding, identity], () => {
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
    const result: PartnerChatDraft = { partnerBinding: binding.value, text }
    if (matching.value) {
      const { requestId, conversationAnchorId, edited } = matching.value
      result.submission = { requestId, conversationAnchorId, ...(edited && { edited }) }
    }
    return result
  }

  async function restoreDraft(incoming: PartnerChatDraft, expected: number) {
    const active = session.value
    const current = () => revision.value === expected && !pendingRequest.value && !composing.value
      && binding.value === incoming.partnerBinding && session.value === active
    if (!current())
      return false
    const receipt = incoming.submission
    let text = incoming.text
    let pending: typeof submission.value
    if (receipt) {
      const scope = partners.scope
      const reference = state.value?.selectedReference
      if (!scope || !reference || !text.trim() || !receipt.requestId || reference.agentBinding !== binding.value
        || state.value?.conversationAnchorId !== receipt.conversationAnchorId) {
        return false
      }

      const { requestId, conversationAnchorId, edited } = receipt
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
    draft.value = text
    submission.value = pending
    return true
  }

  const sending = computed(() => !!pendingRequest.value)
  const previousChat = computed(() => Boolean(matching.value
    && state.value?.status === 'ready' && state.value.conversationAnchorId !== matching.value.conversationAnchorId))
  const needsChoice = computed(() => Boolean(matching.value?.edited && state.value?.status === 'ready' && !previousChat.value))
  const ready = computed(() => state.value?.status === 'ready'
    && state.value.selectedReference?.agentBinding === binding.value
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
    const anchor = state.value?.conversationAnchorId
    if (!current || !anchor)
      return
    const text = draft.value.trim()
    submission.value = original ?? { requestId: crypto.randomUUID(), conversationAnchorId: anchor, text }
    const { requestId } = submission.value
    pendingRequest.value = requestId
    const sent = revision.value
    try {
      await current.send({ requestId, parts: [{ kind: 'text', text }] })
      if (current === session.value && pendingRequest.value === requestId) {
        if (!original?.edited && revision.value === sent)
          draft.value = ''
        submission.value = undefined
      }
    }
    catch {
      // Kit publishes action errors to the conversation that issued the request.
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

  return { draft, revision, writer, inputEvents, sending, previousChat, needsChoice, canSend, send, canRetry, retry, canSendAsNew, sendAsNew, interrupt, collectDraft, restoreDraft }
})
