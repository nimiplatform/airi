import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot, NimiShellElement } from '@nimiplatform/app-shell'

import { getNimiShell } from '@nimiplatform/app-shell'
import { shallowRef } from 'vue'

declare const __AIRI_NIMI_DESKTOP__: boolean

export const AIRI_APP_ID = 'io.github.nimiplatform.airi'
export const AIRI_AI_SLOTS = {
  chat: 'main',
  speech: 'speech',
  transcribe: 'transcribe',
} as const
export type AiriSlotId = typeof AIRI_AI_SLOTS[keyof typeof AIRI_AI_SLOTS]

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

/** Bind AIRI reactive state to the mounted `<nimi-shell>` custom element. */
export function bindNimiShell(shell: NimiShellElement) {
  const sync = () => {
    nimiSession.value = shell.session ?? undefined
    nimiSnapshot.value = shell.snapshot
    const chatSlot = shell.getSlotState(AIRI_AI_SLOTS.chat)
    nimiChatModelReady.value = Boolean(chatSlot && chatSlot.source !== 'unset' && chatSlot.posture === 'ready')
  }
  const events = ['nimi:ready', 'nimi:state-change', 'nimi:scope-change', 'nimi:slot-change'] as const
  for (const eventName of events)
    shell.addEventListener(eventName, sync)
  sync()
  return () => {
    for (const eventName of events)
      shell.removeEventListener(eventName, sync)
    if (nimiSession.value === shell.session) {
      nimiSession.value = undefined
      nimiSnapshot.value = undefined
      nimiChatModelReady.value = false
    }
  }
}

export function openNimiModelDrawer(slotId?: AiriSlotId) {
  getNimiShell()?.openModelDrawer(slotId)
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
