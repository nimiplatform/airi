import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot, NimiShellElement, NimiShellSlotState } from '@nimiplatform/app-shell'

import { computed, shallowRef } from 'vue'

declare const __AIRI_NIMI_DESKTOP__: boolean

export const AIRI_APP_ID = 'io.github.nimiplatform.airi'
export const AIRI_AI_SLOTS = {
  chat: 'main',
  speech: 'speech',
  transcribe: 'transcribe',
} as const
export type AiriSlotId = typeof AIRI_AI_SLOTS[keyof typeof AIRI_AI_SLOTS]

export const nimiShell = shallowRef<NimiShellElement>()
export const nimiCanChooseModel = shallowRef(false)
export const nimiTranscribeModelReady = shallowRef(false)
export const nimiSession = shallowRef<NimiAppSession>()
export const nimiSnapshot = shallowRef<NimiAppSessionSnapshot>()
export const nimiChatModelReady = shallowRef(false)
export const nimiSpeechSlot = shallowRef<NimiShellSlotState | null>(null)
export const nimiSpeechModelReady = computed(() => canUseModelSlot(nimiSpeechSlot.value))

function canUseModelSlot(slot: NimiShellSlotState | null) {
  if (!slot || slot.source === 'unset')
    return false
  return slot.posture === 'local-configured' || slot.posture === 'cloud-configured' || slot.posture === 'external-configured'
}

/** Bind AIRI reactive state to the mounted `<nimi-shell>` custom element. */
export function bindNimiShell(shell: NimiShellElement) {
  nimiShell.value = shell
  let lifetime: AbortSignal | undefined
  function clearModels() {
    nimiCanChooseModel.value = false
    nimiChatModelReady.value = false
    nimiSpeechSlot.value = null
    nimiTranscribeModelReady.value = false
  }
  const sync = () => {
    nimiSession.value = shell.session ?? undefined
    nimiSnapshot.value = shell.snapshot
    const { runtime } = shell.snapshot
    const scope = runtime.status === 'connected' ? runtime.scope : undefined
    if (lifetime !== scope?.signal) {
      lifetime?.removeEventListener('abort', clearModels)
      lifetime = scope?.signal
      lifetime?.addEventListener('abort', clearModels, { once: true })
    }
    if (!scope?.features.modelSettings || scope.signal.aborted)
      return clearModels()
    nimiCanChooseModel.value = true
    nimiChatModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.chat))
    nimiSpeechSlot.value = shell.getSlotState(AIRI_AI_SLOTS.speech)
    nimiTranscribeModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.transcribe))
  }
  const events = ['nimi:ready', 'nimi:state-change', 'nimi:scope-change', 'nimi:slot-change'] as const
  for (const eventName of events)
    shell.addEventListener(eventName, sync)
  sync()
  return () => {
    for (const eventName of events)
      shell.removeEventListener(eventName, sync)
    lifetime?.removeEventListener('abort', clearModels)
    if (nimiShell.value === shell) {
      nimiShell.value = undefined
      nimiSession.value = undefined
      nimiSnapshot.value = undefined
      clearModels()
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
