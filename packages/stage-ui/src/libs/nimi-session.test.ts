import type { NimiShellElement } from '@nimiplatform/app-shell'

import { describe, expect, it, onTestFinished } from 'vitest'

import { bindNimiShell, nimiCanChooseModel, nimiChatModelReady, nimiSpeechModelReady, nimiSpeechSlot, nimiTranscribeModelReady } from './nimi-session'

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
})
