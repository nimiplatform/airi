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
  submission?: Pick<AgentPendingSubmission, 'requestId' | 'conversationAnchorId'>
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
  watch([draft, composing, pendingRequest], () => {
    revision.value++
  }, { flush: 'sync' })
  // Keep the sender's ID until admission succeeds or the user changes the message.
  // Switching partners discards this private receipt. A reconnect never sends.
  const submission = shallowRef<Pick<AgentPendingSubmission, 'text' | 'requestId' | 'conversationAnchorId'>>()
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
    if (submission.value && submission.value.text === text.trim()) {
      const { requestId, conversationAnchorId } = submission.value
      result.submission = { requestId, conversationAnchorId }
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

      const request = { ...receipt, text: text.trim() }
      // A bounded snapshot can confirm a send. A missing turn keeps the
      // same request ID for the next explicit send.
      const admitted = await reconcileAgentSubmission({
        conversation: scope.client.conversation,
        agentHandle: reference.agentHandle,
        submission: { ...request, artifactIds: [] },
        sendIfMissing: false,
        isCurrent: current,
      }).catch(() => false)
      if (!current() || state.value?.conversationAnchorId !== receipt.conversationAnchorId)
        return false
      if (admitted)
        text = ''
      else
        pending = request
    }
    submission.value = pending
    draft.value = text
    return true
  }

  const sending = computed(() => !!pendingRequest.value)
  const previousChat = computed(() => Boolean(submission.value && submission.value.text === draft.value.trim()
    && state.value?.status === 'ready' && state.value.conversationAnchorId !== submission.value.conversationAnchorId))
  const ready = computed(() => state.value?.status === 'ready'
    && state.value.selectedReference?.agentBinding === binding.value
    && !state.value.activeTurnId && !sending.value && !composing.value && !!draft.value.trim())
  const canSend = computed(() => ready.value && !previousChat.value)
  const canSendAsNew = computed(() => ready.value && previousChat.value)
  async function sendAsNew() {
    if (!canSendAsNew.value)
      return
    submission.value = undefined
    await send()
  }

  async function send() {
    const current = session.value
    const anchor = state.value?.conversationAnchorId
    if (!canSend.value || !current || !anchor)
      return
    const text = draft.value.trim()
    if (!submission.value || submission.value.text !== text)
      submission.value = { requestId: crypto.randomUUID(), text, conversationAnchorId: anchor }
    const { requestId } = submission.value
    pendingRequest.value = requestId
    const sent = revision.value
    try {
      await current.send({ requestId, parts: [{ kind: 'text', text }] })
      if (current === session.value && pendingRequest.value === requestId) {
        submission.value = undefined
        if (revision.value === sent)
          draft.value = ''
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

  return { draft, revision, writer, inputEvents, sending, previousChat, canSend, send, canSendAsNew, sendAsNew, interrupt, collectDraft, restoreDraft }
})
