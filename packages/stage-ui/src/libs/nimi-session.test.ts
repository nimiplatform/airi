import type { NimiAppScope, NimiAppSessionSnapshot, NimiShellElement, NimiShellSlotState } from '@nimiplatform/app-shell'

import { describe, expect, it, onTestFinished } from 'vitest'

import {
  bindNimiShell,
  NIMI_REVOCATION_REASON_CODES,
  nimiCanChooseModel,
  nimiChatModelReady,
  nimiRevoked,
  nimiScope,
  nimiSignedOut,
  nimiSpeechModelReady,
  nimiSpeechSlot,
  nimiTranscribeModelReady,
  nimiViewKey,
  requireNimiScope,
} from './nimi-session'

function createScope(viewKey = 'view-1', modelSettings = true) {
  const lifetime = new AbortController()
  const scope: NimiAppScope = {
    viewKey,
    features: { modelSettings, localAgents: true, agentManagement: true } as NimiAppScope['features'],
    signal: lifetime.signal,
    client: {} as NimiAppScope['client'],
  }
  return { lifetime, scope }
}

function createDesktopShell(options: {
  scope?: NimiAppScope
  snapshot?: Partial<NimiAppSessionSnapshot>
  slots?: Record<string, Partial<NimiShellSlotState>>
} = {}) {
  const slots = new Map(Object.entries(options.slots ?? {}))
  const snapshot = {
    identity: {
      status: 'signed-in',
      user: null,
      viewKey: options.scope?.viewKey ?? 'view-1',
      signal: options.scope?.signal ?? new AbortController().signal,
    },
    runtime: options.scope
      ? { status: 'connected', scope: options.scope }
      : { status: 'disconnected' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
    ...options.snapshot,
  } as NimiAppSessionSnapshot

  const shell = Object.assign(new EventTarget() as NimiShellElement, {
    session: {},
    snapshot,
    getSlotState: (slot: string) => {
      const value = slots.get(slot)
      return value ? ({ ...value } as NimiShellSlotState) : null
    },
  })
  return { shell, slots }
}

describe('model choices for AIRI', () => {
  it('tracks chat, speech and hearing separately and clears all three on revocation', () => {
    const chat = { source: 'unset', posture: 'not-configured', modelName: '' }
    const speech = { source: 'local', posture: 'local-configured', voiceId: 'first' }
    const transcribe = { source: 'cloud', posture: 'not-configured', modelName: 'Account default' }
    const slots = new Map(Object.entries({ main: chat, speech, transcribe }))
    const lifetime = new AbortController()
    const scope = { features: { modelSettings: true }, signal: lifetime.signal }
    const shell = Object.assign(new EventTarget() as NimiShellElement, {
      session: {},
      snapshot: { runtime: { status: 'connected', scope } },
      getSlotState: (slot: string) => ({ ...slots.get(slot) }),
    })
    const unbind = bindNimiShell(shell)
    onTestFinished(unbind)
    expect(nimiChatModelReady.value).toBe(false)
    expect(nimiSpeechSlot.value?.voiceId).toBe('first')
    expect(nimiSpeechModelReady.value).toBe(true)
    expect(nimiTranscribeModelReady.value).toBe(false)
    transcribe.posture = 'cloud-configured'
    shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'transcribe' } }))
    expect(nimiTranscribeModelReady.value).toBe(true)

    for (const [source, posture, available] of [
      ['local', 'local-configured', true],
      ['cloud', 'cloud-configuration-blocked', false],
      ['cloud', 'cloud-configured', true],
      ['local-service', 'external-selection-missing', false],
      ['local-service', 'external-configured', true],
      ['local', 'local-feature-mismatch', false],
      ['cloud', 'not-configured', false],
    ] as const) {
      Object.assign(chat, { source, posture, modelName: 'Resolved model' })
      shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'main' } }))
      expect(nimiChatModelReady.value).toBe(available)
    }
    speech.voiceId = 'second'
    shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'speech' } }))
    expect(nimiSpeechSlot.value?.voiceId).toBe('second')
    expect(nimiChatModelReady.value).toBe(false)

    chat.posture = 'cloud-configured'
    shell.dispatchEvent(new Event('nimi:slot-change'))
    expect(nimiChatModelReady.value).toBe(true)
    lifetime.abort()
    expect(nimiChatModelReady.value).toBe(false)
    expect(nimiSpeechSlot.value).toBeNull()
    expect(nimiTranscribeModelReady.value).toBe(false)
    expect(nimiCanChooseModel.value).toBe(false)
    shell.dispatchEvent(new Event('nimi:slot-change'))
    expect(nimiTranscribeModelReady.value).toBe(false)
    Object.assign(shell.snapshot, { runtime: { status: 'disconnected' } })
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(nimiSpeechSlot.value).toBeNull()
    expect(nimiChatModelReady.value).toBe(false)
  })

  it('keeps text chat ready when speech and transcription slots are unconfigured', () => {
    const { scope } = createScope('desktop-text-only')
    const { shell } = createDesktopShell({
      scope,
      slots: {
        main: { source: 'cloud', posture: 'cloud-configured', modelName: 'Chat Model' },
        speech: { source: 'unset', posture: 'not-configured', modelName: '' },
        transcribe: { source: 'unset', posture: 'not-configured', modelName: '' },
      },
    })
    onTestFinished(bindNimiShell(shell))

    expect(nimiChatModelReady.value).toBe(true)
    expect(nimiSpeechModelReady.value).toBe(false)
    expect(nimiTranscribeModelReady.value).toBe(false)
    expect(requireNimiScope()).toBe(scope)
  })
})

describe('app-shell 0.27.0 Desktop lifecycle', () => {
  it('resolves viewKey with ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null', () => {
    const { scope } = createScope('scope-view-key')
    const { shell } = createDesktopShell({
      scope,
      snapshot: {
        webView: { viewKey: 'web-view-key', scope },
      },
    })
    onTestFinished(bindNimiShell(shell))

    // Initial sync uses snapshot.webView.viewKey before scope.viewKey.
    expect(nimiViewKey.value).toBe('web-view-key')

    // Event detail viewKey takes highest precedence.
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope, viewKey: 'event-view-key', retained: false, reason: 'connected' },
    }))
    expect(nimiViewKey.value).toBe('event-view-key')

    // With Desktop webView === null, scope.viewKey is used consistently.
    Object.assign(shell, {
      snapshot: { ...shell.snapshot, webView: null },
    })
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }))
    expect(nimiViewKey.value).toBe('scope-view-key')

    // Disconnected with webView === null resolves to null.
    Object.assign(shell, {
      snapshot: { ...shell.snapshot, runtime: { status: 'disconnected' }, webView: null },
    })
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }))
    expect(nimiViewKey.value).toBeNull()
  })

  it('keeps Desktop webView === null consistent across nimi:scope-change and same-tick nimi:state-change', () => {
    const { scope } = createScope('desktop-view-1')
    const { shell } = createDesktopShell({
      scope,
      slots: { main: { source: 'cloud', posture: 'cloud-configured', modelName: 'Model' } },
    })
    onTestFinished(bindNimiShell(shell))

    // Connected pair: scope-change + same-tick state-change agree on viewKey and scope.
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope, viewKey: 'desktop-view-1', retained: false, reason: 'connected' },
    }))
    expect(nimiViewKey.value).toBe('desktop-view-1')
    expect(nimiScope.value).toBe(scope)
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: shell.snapshot } }))
    expect(nimiViewKey.value).toBe('desktop-view-1')
    expect(nimiScope.value).toBe(scope)

    // Disconnected pair: scope-change + same-tick state-change agree on null.
    const disconnectedSnapshot: NimiAppSessionSnapshot = {
      ...shell.snapshot,
      runtime: { status: 'disconnected' },
      webView: null,
    }
    Object.assign(shell, { snapshot: disconnectedSnapshot })
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'transient-disconnect' },
    }))
    expect(nimiViewKey.value).toBeNull()
    expect(nimiScope.value).toBeNull()
    expect(nimiRevoked.value).toBe(false)
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: disconnectedSnapshot } }))
    expect(nimiViewKey.value).toBeNull()
    expect(nimiScope.value).toBeNull()
    expect(nimiRevoked.value).toBe(false)
  })

  it('enforces revocation-first on snapshot.pendingRevocation even alongside signed-out reason', () => {
    const { scope } = createScope('desktop-pending')
    const { shell } = createDesktopShell({
      scope,
      slots: { main: { source: 'cloud', posture: 'cloud-configured', modelName: 'Model' } },
    })
    onTestFinished(bindNimiShell(shell))
    expect(nimiChatModelReady.value).toBe(true)

    const pendingSnapshot: NimiAppSessionSnapshot = {
      ...shell.snapshot,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      pendingRevocation: true,
      webView: null,
    }
    Object.assign(shell, { snapshot: pendingSnapshot })
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: pendingSnapshot } }))

    expect(nimiRevoked.value).toBe(true)
    expect(nimiScope.value).toBeNull()
    expect(nimiViewKey.value).toBeNull()
    expect(nimiChatModelReady.value).toBe(false)
    expect(() => requireNimiScope()).toThrow()
  })

  it.each(Array.from(NIMI_REVOCATION_REASON_CODES))('latches revocation and clears models for canonical code %s', (reasonCode) => {
    const { scope } = createScope(`view-${reasonCode}`)
    const { shell } = createDesktopShell({
      scope,
      slots: { main: { source: 'local', posture: 'local-configured', modelName: 'Local' } },
    })
    onTestFinished(bindNimiShell(shell))
    expect(nimiChatModelReady.value).toBe(true)
    expect(nimiRevoked.value).toBe(false)

    const revokedSnapshot: NimiAppSessionSnapshot = {
      ...shell.snapshot,
      issue: { area: 'identity', message: 'Revoked', reasonCode },
      webView: null,
    }
    Object.assign(shell, { snapshot: revokedSnapshot })
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: revokedSnapshot } }))

    expect(nimiRevoked.value).toBe(true)
    expect(nimiScope.value).toBeNull()
    expect(nimiViewKey.value).toBeNull()
    expect(nimiCanChooseModel.value).toBe(false)
    expect(nimiChatModelReady.value).toBe(false)
    expect(() => requireNimiScope()).toThrow()
  })

  it('preserves active revocation latch on non-explicit identity signed-out and clears latch only on explicit signed-out', () => {
    const { scope } = createScope('desktop-latch')
    const { shell } = createDesktopShell({
      scope,
      slots: { main: { source: 'cloud', posture: 'cloud-configured', modelName: 'Model' } },
    })
    onTestFinished(bindNimiShell(shell))

    // Trigger revocation via nimi:scope-change(reason: 'revoked') + same-tick state-change.
    const revokedSnapshot: NimiAppSessionSnapshot = {
      ...shell.snapshot,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      issue: { area: 'identity', message: 'Paused', reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' },
      pendingRevocation: false,
      webView: null,
    }
    Object.assign(shell, { snapshot: revokedSnapshot })
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
    }))
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: revokedSnapshot } }))
    expect(nimiRevoked.value).toBe(true)
    expect(nimiViewKey.value).toBeNull()

    // Non-explicit identity: signed-out (no runtime.reason === 'signed-out') MUST preserve the latch.
    const nonExplicitSignedOut: NimiAppSessionSnapshot = {
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      webView: null,
    }
    Object.assign(shell, { snapshot: nonExplicitSignedOut })
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
    }))
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: nonExplicitSignedOut } }))
    expect(nimiRevoked.value).toBe(true)
    expect(nimiSignedOut.value).toBe(true)
    expect(nimiScope.value).toBeNull()
    expect(nimiViewKey.value).toBeNull()

    // Explicit signed-out clears the active revocation latch and keeps private state cleared.
    const explicitSignedOut: NimiAppSessionSnapshot = {
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      webView: null,
    }
    Object.assign(shell, { snapshot: explicitSignedOut })
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
    }))
    shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: explicitSignedOut } }))
    expect(nimiRevoked.value).toBe(false)
    expect(nimiSignedOut.value).toBe(true)
    expect(nimiScope.value).toBeNull()
    expect(nimiViewKey.value).toBeNull()
    expect(nimiChatModelReady.value).toBe(false)
  })
})
