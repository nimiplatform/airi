import { defineStore, storeToRefs } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnersStore } from './nimi-partners'

/** Each chat window owns its Runtime conversation and unsent text across layout changes. */
export const useNimiPartnerChatStore = defineStore('nimi-partner-chat', () => {
  const { binding, selected, session, state } = storeToRefs(useNimiPartnersStore())
  const draft = ref('')
  const pendingRequest = shallowRef<string>()
  // Keep the sender's ID until admission succeeds or the user changes the message.
  // Switching partners discards this private receipt. A reconnect never sends.
  let submission: { requestId: string, text: string, anchor: string } | undefined
  const identity = computed(() => nimiSnapshot.value?.identity.status === 'signed-in' ? nimiSnapshot.value.identity.viewKey : undefined)
  watch([binding, identity], () => {
    draft.value = ''
    submission = undefined
  }, { flush: 'sync' })

  watch([session, selected], ([current, partner]) => {
    pendingRequest.value = undefined
    if (current && partner)
      void current.selectReference(partner.agentHandle)
    else if (current?.getState().selectedReference)
      void current.clearSelection()
  }, { immediate: true, flush: 'sync' })

  const canSend = computed(() => state.value?.status === 'ready'
    && state.value.selectedReference?.agentBinding === binding.value
    && !state.value.activeTurnId && !pendingRequest.value && !!draft.value.trim())

  async function send() {
    const current = session.value
    const anchor = state.value?.conversationAnchorId
    if (!canSend.value || !current || !anchor)
      return
    const text = draft.value.trim()
    if (!submission || submission.text !== text || submission.anchor !== anchor)
      submission = { requestId: crypto.randomUUID(), text, anchor }
    const { requestId } = submission
    pendingRequest.value = requestId
    try {
      await current.send({ requestId, parts: [{ kind: 'text', text }] })
      if (current === session.value && pendingRequest.value === requestId) {
        submission = undefined
        if (draft.value.trim() === text)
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

  return { draft, canSend, send, interrupt }
})
