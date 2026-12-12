import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot, NimiShellElement, NimiShellSlotState } from '@nimiplatform/app-shell'

import { getNimiShell } from '@nimiplatform/app-shell'
import { computed, shallowRef } from 'vue'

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
export const nimiChatModelReady = shallowRef(false)
export const nimiSpeechSlot = shallowRef<NimiShellSlotState | null>(null)
export const nimiSpeechModelReady = computed(() => canUseModelSlot(nimiSpeechSlot.value))

function canUseModelSlot(slot: NimiShellSlotState | null) {
  if (!slot || slot.source === 'unset')
    return false
  // A resolved account default can supply a model without an app-specific intent.
  if (slot.posture === 'not-configured')
    return Boolean(slot.modelName)
  return slot.posture === 'local-configured' || slot.posture === 'cloud-configured' || slot.posture === 'external-configured'
}

/** Bind AIRI reactive state to the mounted `<nimi-shell>` custom element. */
export function bindNimiShell(shell: NimiShellElement) {
  const sync = () => {
    nimiSession.value = shell.session ?? undefined
    nimiSnapshot.value = shell.snapshot
    const connected = shell.snapshot.runtime.status === 'connected'
    nimiChatModelReady.value = connected && canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.chat))
    nimiSpeechSlot.value = connected ? shell.getSlotState(AIRI_AI_SLOTS.speech) : null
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
      nimiSpeechSlot.value = null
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
