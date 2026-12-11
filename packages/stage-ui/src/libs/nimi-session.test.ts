import type { NimiShellElement } from '@nimiplatform/app-shell'

import { describe, expect, it, onTestFinished } from 'vitest'

import { bindNimiShell, nimiChatModelReady, nimiSpeechSlot } from './nimi-session'

describe('model choices for AIRI', () => {
  it('tracks chat and speech separately and releases both when disconnected', () => {
    const chat = { source: 'unset', posture: 'not-configured', modelName: '' }
    const speech = { source: 'local', voiceId: 'first' }
    const shell = Object.assign(new EventTarget() as NimiShellElement, {
      session: {},
      snapshot: { runtime: { status: 'connected' } },
      getSlotState: (slot: string) => slot === 'main' ? { ...chat } : { ...speech },
    })
    const unbind = bindNimiShell(shell)
    onTestFinished(unbind)
    expect(nimiChatModelReady.value).toBe(false)
    expect(nimiSpeechSlot.value?.voiceId).toBe('first')

    for (const [source, posture, available] of [
      ['local', 'local-configured', true],
      ['cloud', 'cloud-configuration-blocked', false],
      ['cloud', 'cloud-configured', true],
      ['local-service', 'external-selection-missing', false],
      ['local-service', 'external-configured', true],
      ['local', 'local-feature-mismatch', false],
      ['cloud', 'not-configured', true],
    ] as const) {
      Object.assign(chat, { source, posture, modelName: 'Resolved model' })
      shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'main' } }))
      expect(nimiChatModelReady.value).toBe(available)
    }
    speech.voiceId = 'second'
    shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'speech' } }))
    expect(nimiSpeechSlot.value?.voiceId).toBe('second')
    expect(nimiChatModelReady.value).toBe(true)

    shell.snapshot.runtime.status = 'disconnected'
    shell.dispatchEvent(new Event('nimi:state-change'))
    expect(nimiSpeechSlot.value).toBeNull()
    expect(nimiChatModelReady.value).toBe(false)
  })
})
