import type { AppConversationEntryState } from '@nimiplatform/kit/features/chat/headless'

import { createAppConversationEntrySession, createBrowserAppConversationHostPort } from '@nimiplatform/kit/features/chat/headless'
import { useLocalStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { isRevokedNimiSnapshot, nimiRevoked, nimiScope, nimiSession, nimiShell, nimiSnapshot } from '../libs/nimi-session'

/** Other windows can detect a partner change without a conversation session. */
export const NIMI_PARTNER_BINDING_KEY = 'airi/nimi/selected-partner'

export const useNimiPartnersStore = defineStore('nimi-partners', () => {
  // Only the reference binding survives a restart. Handles belong to one Runtime session.
  const binding = useLocalStorage(NIMI_PARTNER_BINDING_KEY, '', { writeDefaults: false, flush: 'sync' })
  const scope = computed(() => {
    if (nimiRevoked.value || isRevokedNimiSnapshot(nimiSnapshot.value))
      return undefined
    const active = nimiShell.value
      ? nimiScope.value
      : (nimiSnapshot.value?.runtime.status === 'connected' ? nimiSnapshot.value.runtime.scope : null)
    return active && !active.signal.aborted && active.features.localAgents ? active : undefined
  })
  const session = shallowRef<ReturnType<typeof createAppConversationEntrySession>>()
  const state = shallowRef<AppConversationEntryState>()
  const selected = computed(() => state.value?.references.find(ref => ref.agentBinding === binding.value))
  const partnerMode = computed(() => Boolean(nimiSession.value && binding.value))

  const canManage = computed(() => !!(scope.value?.features.agentManagement && selected.value
    && state.value?.status !== 'stale' && state.value?.status !== 'loading-references'))

  function manageSelected() {
    const partner = selected.value
    if (partner && canManage.value && !scope.value?.signal.aborted)
      nimiShell.value?.openCenter({ section: 'agents', agentHandle: partner.agentHandle })
  }

  async function refresh() {
    const current = session.value
    if (!current)
      return
    await current.loadReferences()
    if (current === session.value && current.getState().status === 'select-reference' && !selected.value)
      binding.value = ''
  }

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

  return { binding, scope, session, state, selected, partnerMode, canManage, manageSelected, refresh }
})
