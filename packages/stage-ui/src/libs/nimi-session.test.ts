import type { NimiAppScope, NimiAppSessionSnapshot, NimiShellElement, NimiShellSlotState } from '@nimiplatform/app-shell'

import { describe, expect, it, onTestFinished } from 'vitest'

import {
  bindNimiShell,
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
    webView: null,
    pendingRevocation: false,
    identity: {
      status: 'signed-in',
      user: null,
      viewKey: 'identity-1',
      signal: options.scope?.signal ?? new AbortController().signal,
    },
    runtime: options.scope
      ? { status: 'connected', scope: options.scope }
      : { status: 'disconnected' },
    busy: 'none',
    issue: null,
    revoked: false,
    view: options.scope ? { viewKey: options.scope.viewKey, scope: options.scope } : null,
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
    const { lifetime, scope } = createScope()
    const { shell } = createDesktopShell({ scope })
    Object.assign(shell, { getSlotState: (slot: string) => ({ ...slots.get(slot) }) })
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
    Object.assign(shell, { snapshot: { ...shell.snapshot, runtime: { status: 'disconnected' }, view: null } })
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

describe('desktop session lifecycle', () => {
  it('uses the admitted view key and never authorizes an operation from identity alone', () => {
    const { scope } = createScope('connection-1')
    const { shell } = createDesktopShell({ scope, snapshot: { view: { viewKey: 'web-1', scope } } })
    onTestFinished(bindNimiShell(shell))
    expect(nimiViewKey.value).toBe('web-1')
    Object.assign(shell, { snapshot: { ...shell.snapshot, runtime: { status: 'recovering' }, view: { viewKey: 'web-1', scope: null } } })
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(nimiViewKey.value).toBe('web-1')
    expect(nimiScope.value).toBeNull()
    expect(requireNimiScope).toThrow()
    expect(nimiRevoked.value).toBe(false)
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
      view: null,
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

  it('blocks an initially revoked session without an issue, then observes confirmed sign-out and a new view', () => {
    const { scope } = createScope('connection-2')
    const { shell } = createDesktopShell({ scope, snapshot: { revoked: true, view: null } })
    onTestFinished(bindNimiShell(shell))
    expect(nimiRevoked.value).toBe(true)
    expect(nimiCanChooseModel.value).toBe(false)
    expect(requireNimiScope).toThrow()
    const signedOut = { ...shell.snapshot, identity: { status: 'signed-out' }, runtime: { status: 'disconnected', reason: 'signed-out' } }
    Object.assign(shell, { snapshot: { ...signedOut, pendingRevocation: true } })
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(nimiRevoked.value).toBe(true)
    Object.assign(shell, { snapshot: { ...signedOut, revoked: false } })
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(nimiRevoked.value).toBe(false)
    expect(nimiSignedOut.value).toBe(true)
    const fresh = createScope('connection-3').scope
    Object.assign(shell, { snapshot: createDesktopShell({ scope: fresh }).shell.snapshot })
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(requireNimiScope()).toBe(fresh)
    expect(nimiViewKey.value).toBe('connection-3')
  })
})
