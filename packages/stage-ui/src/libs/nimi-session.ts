import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot, NimiShellElement, NimiShellEvents, NimiShellSlotState } from '@nimiplatform/app-shell'

import { computed, shallowRef } from 'vue'

declare const __AIRI_NIMI_DESKTOP__: boolean

export const AIRI_APP_ID = 'io.github.nimiplatform.airi'
export const AIRI_AI_SLOTS = {
  chat: 'main',
  speech: 'speech',
  transcribe: 'transcribe',
} as const
export type AiriSlotId = typeof AIRI_AI_SLOTS[keyof typeof AIRI_AI_SLOTS]

/** Canonical revocation reason codes emitted by `@nimiplatform/app-shell@0.27.0`. */
export const NIMI_REVOCATION_REASON_CODES: ReadonlySet<string> = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
])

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

function isRevocationReasonCode(reasonCode: unknown): boolean {
  return typeof reasonCode === 'string' && NIMI_REVOCATION_REASON_CODES.has(reasonCode)
}

/** Reports whether a shell snapshot carries pending revocation or a canonical revocation issue. */
export function isRevokedNimiSnapshot(snapshot: NimiAppSessionSnapshot | undefined): boolean {
  if (!snapshot)
    return false
  return Boolean(snapshot.pendingRevocation) || isRevocationReasonCode(snapshot.issue?.reasonCode)
}

/** Bind AIRI reactive state to the mounted `<nimi-shell>` custom element. */
export function bindNimiShell(shell: NimiShellElement) {
  nimiShell.value = shell
  let lifetime: AbortSignal | undefined
  let revokedLatch = false
  let revokedScope: NimiAppScope | null = null

  function clearModels() {
    nimiCanChooseModel.value = false
    nimiChatModelReady.value = false
    nimiSpeechSlot.value = null
    nimiTranscribeModelReady.value = false
  }

  function handleAbort() {
    clearModels()
    nimiScope.value = null
    if (!nimiSnapshot.value?.webView?.viewKey)
      nimiViewKey.value = null
  }

  const sync = (event?: Event) => {
    const detail = event instanceof CustomEvent ? event.detail as Record<string, unknown> | null | undefined : undefined
    const eventType = event?.type
    const snapshot = ((eventType === 'nimi:ready' || eventType === 'nimi:state-change') && detail?.snapshot
      ? detail.snapshot
      : shell.snapshot) as NimiAppSessionSnapshot | undefined

    nimiSession.value = shell.session ?? undefined
    nimiSnapshot.value = snapshot

    const runtime = snapshot?.runtime
    const snapshotScope: NimiAppScope | null = runtime?.status === 'connected'
      ? runtime.scope
      : (snapshot?.webView?.scope ?? null)
    const scopeChangeDetail = eventType === 'nimi:scope-change'
      ? detail as NimiShellEvents['nimi:scope-change']['detail'] | undefined
      : undefined
    const disconnectedDetail = eventType === 'nimi:disconnected'
      ? detail as NimiShellEvents['nimi:disconnected']['detail'] | undefined
      : undefined
    const revokedDetail = eventType === 'nimi:revoked'
      ? detail as NimiShellEvents['nimi:revoked']['detail'] | undefined
      : undefined

    const hasEventScope = eventType === 'nimi:scope-change' && detail != null && 'scope' in detail
    const rawScope = hasEventScope ? (scopeChangeDetail?.scope ?? null) : snapshotScope
    const liveScope = rawScope && !rawScope.signal?.aborted ? rawScope : null

    const snapshotRevoked = isRevokedNimiSnapshot(snapshot)
    const eventRevoked = eventType === 'nimi:revoked'
      || scopeChangeDetail?.reason === 'revoked'
      || isRevocationReasonCode(revokedDetail?.reasonCode)
    const revokingNow = snapshotRevoked || eventRevoked

    const explicitSignedOut = runtime?.status === 'disconnected' && runtime.reason === 'signed-out'
    const identitySignedOut = snapshot?.identity?.status === 'signed-out'
    const identityUnavailable = snapshot?.identity?.status === 'unavailable'
    const connectedNow = runtime?.status === 'connected'
      || (eventType === 'nimi:scope-change' && scopeChangeDetail?.reason === 'connected')
    const healthyConnected = !revokingNow
      && !explicitSignedOut
      && !identitySignedOut
      && !identityUnavailable
      && connectedNow
      && liveScope !== null

    // Revocation takes precedence over sign-out. Explicit sign-out clears the
    // latch, while non-explicit `identity: signed-out` keeps an active latch.
    if (revokingNow) {
      revokedLatch = true
      revokedScope = liveScope ?? snapshotScope ?? revokedScope
    }
    else if (explicitSignedOut) {
      revokedLatch = false
      revokedScope = null
    }
    else if (healthyConnected && liveScope !== revokedScope) {
      revokedLatch = false
      revokedScope = null
    }

    nimiRevoked.value = revokedLatch
    nimiSignedOut.value = explicitSignedOut || identitySignedOut || scopeChangeDetail?.reason === 'signed-out'

    const effectiveScope = (revokedLatch || explicitSignedOut || identitySignedOut || identityUnavailable || eventType === 'nimi:disconnected')
      ? null
      : liveScope

    if (lifetime !== effectiveScope?.signal) {
      lifetime?.removeEventListener('abort', handleAbort)
      lifetime = effectiveScope?.signal
      lifetime?.addEventListener('abort', handleAbort, { once: true })
    }

    nimiScope.value = effectiveScope

    // Unified viewKey precedence:
    // ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null
    const unretainedDisconnect = (eventType === 'nimi:scope-change' && scopeChangeDetail?.retained === false && effectiveScope === null)
      || (eventType === 'nimi:disconnected' && disconnectedDetail?.retained === false)
    if (revokedLatch || explicitSignedOut || identitySignedOut || unretainedDisconnect) {
      nimiViewKey.value = null
    }
    else {
      const detailViewKey = typeof scopeChangeDetail?.viewKey === 'string' ? scopeChangeDetail.viewKey : null
      const webViewKey = typeof snapshot?.webView?.viewKey === 'string' ? snapshot.webView.viewKey : null
      const scopeViewKey = typeof effectiveScope?.viewKey === 'string' ? effectiveScope.viewKey : null
      nimiViewKey.value = detailViewKey ?? webViewKey ?? scopeViewKey ?? null
    }

    if (!effectiveScope?.features.modelSettings || effectiveScope.signal.aborted)
      return clearModels()
    nimiCanChooseModel.value = true
    nimiChatModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.chat))
    nimiSpeechSlot.value = shell.getSlotState(AIRI_AI_SLOTS.speech)
    nimiTranscribeModelReady.value = canUseModelSlot(shell.getSlotState(AIRI_AI_SLOTS.transcribe))
  }
  const events = ['nimi:ready', 'nimi:state-change', 'nimi:scope-change', 'nimi:slot-change', 'nimi:revoked', 'nimi:disconnected'] as const
  for (const eventName of events)
    shell.addEventListener(eventName, sync)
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
    : (nimiSnapshot.value?.runtime.status === 'connected' ? nimiSnapshot.value.runtime.scope : null)
  if (!scope)
    throw new Error('Connect AIRI to Nimi Home to use this model.')
  scope.signal.throwIfAborted()
  return scope
}
