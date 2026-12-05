import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/kit/core/app-session'

import { shallowRef } from 'vue'

declare const __AIRI_NIMI_DESKTOP__: boolean

export const nimiSession = shallowRef<NimiAppSession>()
export const nimiSnapshot = shallowRef<NimiAppSessionSnapshot>()
export const nimiModelSettingsOpen = shallowRef(false)
export const nimiChatModelReady = shallowRef(false)
export const nimiPartnerListRevision = shallowRef(0)
export const nimiCapabilities = ['text.generate', 'audio.synthesize', 'audio.transcribe'] as const
export type AiriCapability = typeof nimiCapabilities[number]

/** Subscribe before AIRI mounts so a disconnected window keeps its active draft. */
export function bindNimiSession(session: NimiAppSession) {
  nimiSession.value = session
  const refresh = () => {
    nimiSnapshot.value = session.getSnapshot()
  }
  const unsubscribe = session.subscribe(refresh)
  refresh()
  return () => {
    unsubscribe()
    if (nimiSession.value === session) {
      nimiSession.value = undefined
      nimiSnapshot.value = undefined
    }
  }
}

export function isNimiSession() {
  return nimiSession.value !== undefined || (typeof __AIRI_NIMI_DESKTOP__ !== 'undefined' && __AIRI_NIMI_DESKTOP__)
}

export function requireNimiScope(): NimiAppScope {
  const runtime = nimiSnapshot.value?.runtime
  if (runtime?.status !== 'connected')
    throw new Error('Connect AIRI to Nimi Home to use this model.')
  runtime.scope.signal.throwIfAborted()
  return runtime.scope
}
