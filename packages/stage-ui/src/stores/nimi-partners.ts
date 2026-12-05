import type { AppConversationEntryState } from '@nimiplatform/kit/features/chat/headless'

import { createAppConversationEntrySession, createBrowserAppConversationHostPort } from '@nimiplatform/kit/features/chat/headless'
import { useLocalStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { nimiPartnerListRevision, nimiSession, nimiSnapshot } from '../libs/nimi-session'

export const useNimiPartnersStore = defineStore('nimi-partners', () => {
  // Only the reference binding survives a restart. Handles belong to one Runtime session.
  const binding = useLocalStorage('airi/nimi/selected-partner', '', { writeDefaults: false, flush: 'sync' })
  const scope = computed(() => nimiSnapshot.value?.runtime.status === 'connected' ? nimiSnapshot.value.runtime.scope : undefined)
  const session = shallowRef<ReturnType<typeof createAppConversationEntrySession>>()
  const state = shallowRef<AppConversationEntryState>()
  const selected = computed(() => state.value?.references.find(ref => ref.agentBinding === binding.value))
  const partnerMode = computed(() => Boolean(nimiSession.value && binding.value))

  async function refresh() {
    const current = session.value
    if (!current)
      return
    await current.loadReferences()
    if (current === session.value && current.getState().status === 'select-reference' && !selected.value)
      binding.value = ''
  }

  watch(nimiPartnerListRevision, refresh)

  watch(scope, (active, _, cleanup) => {
    if (!active || active.signal.aborted)
      return
    const current = createAppConversationEntrySession({ client: active.client, hostPort: createBrowserAppConversationHostPort() })
    session.value = current
    const unobserve = current.observe(value => state.value = value)
    function release() {
      unobserve()
      session.value = undefined
      state.value = undefined
      void current.dispose()
    }
    active.signal.addEventListener('abort', release, { once: true })
    cleanup(() => {
      active.signal.removeEventListener('abort', release)
      if (session.value === current)
        release()
    })
    void refresh()
  }, { immediate: true, flush: 'sync' })

  return { binding, scope, session, state, selected, partnerMode, refresh }
})
