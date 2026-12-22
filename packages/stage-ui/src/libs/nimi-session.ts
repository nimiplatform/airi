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
export const nimiScope = shallowRef<NimiAppScope | null>(null)
export const nimiViewKey = shallowRef<string | null>(null)
export const nimiRevoked = shallowRef(false)
export const nimiSignedOut = shallowRef(false)
export const nimiChatModelReady = shallowRef(false)
export const nimiSpeechSlot = shallowRef<NimiShellSlotState | null>(null)
export const nimiSpeechModelReady = computed(() => canUseModelSlot(nimiSpeechSlot.value))

function canUseModelSlot(slot: NimiShellSlotState | null) {
  if (!slot || slot.source === 'unset')
    return false
  return slot.posture === 'local-configured' || slot.posture === 'cloud-configured' || slot.posture === 'external-configured'
}

/** Read the Shell's revocation state, including while the diagnostic issue is absent. */
export function isRevokedNimiSnapshot(snapshot: NimiAppSessionSnapshot | undefined): boolean {
  return snapshot?.revoked === true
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

  function handleAbort() {
    clearModels()
    nimiScope.value = null
    if (!nimiSnapshot.value?.view?.viewKey)
      nimiViewKey.value = null
  }

  const sync = () => {
    const snapshot = shell.snapshot
    nimiSession.value = shell.session ?? undefined
    nimiSnapshot.value = snapshot
    nimiRevoked.value = snapshot.revoked
    nimiSignedOut.value = snapshot.identity.status === 'signed-out'

    const view = snapshot.revoked ? null : snapshot.view
    const effectiveScope = view?.scope && !view.scope.signal.aborted ? view.scope : null
    nimiViewKey.value = view?.viewKey ?? null
    if (lifetime !== effectiveScope?.signal) {
      lifetime?.removeEventListener('abort', handleAbort)
      lifetime = effectiveScope?.signal
      lifetime?.addEventListener('abort', handleAbort, { once: true })
    }

    nimiScope.value = effectiveScope
    if (!effectiveScope?.features.modelSettings || effectiveScope.signal.aborted)
      return clearModels()
    nimiCanChooseModel.value = true
    nimiChatModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.chat))
    nimiSpeechSlot.value = shell.getSlotState(AIRI_AI_SLOTS.speech)
    nimiTranscribeModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.transcribe))
  }
  const events = ['nimi:ready', 'nimi:state-change', 'nimi:scope-change', 'nimi:slot-change'] as const
  for (const eventName of events)
    shell.addEventListener(eventName, sync)
  if (shell.snapshot)
    sync()
  return () => {
    for (const eventName of events)
      shell.removeEventListener(eventName, sync)
    lifetime?.removeEventListener('abort', handleAbort)
    if (nimiShell.value === shell) {
      nimiShell.value = undefined
      nimiSession.value = undefined
      nimiSnapshot.value = undefined
      nimiScope.value = null
      nimiViewKey.value = null
      nimiRevoked.value = false
      nimiSignedOut.value = false
      clearModels()
    }
  }
}

export function isNimiSession() {
  return nimiSession.value !== undefined || (typeof __AIRI_NIMI_DESKTOP__ !== 'undefined' && __AIRI_NIMI_DESKTOP__)
}

export function requireNimiScope(): NimiAppScope {
  if (nimiRevoked.value || isRevokedNimiSnapshot(nimiSnapshot.value))
    throw new Error('Connect AIRI to Nimi Home to use this model.')
  const scope = nimiShell.value
    ? nimiScope.value
    : nimiSnapshot.value?.view?.scope
  if (!scope)
    throw new Error('Connect AIRI to Nimi Home to use this model.')
  scope.signal.throwIfAborted()
  return scope
}
