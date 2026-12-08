import { describe, expect, it, vi } from 'vitest'

import { requireNimiScope } from './nimi-session'
import { selectedNimiVoice } from './nimi-voice-preset'

const state = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('./nimi-session', () => ({
  AIRI_AI_SLOTS: { chat: 'main', speech: 'speech', transcribe: 'transcribe' },
  requireNimiScope: () => ({
    signal: new AbortController().signal,
    client: { aiConfig: { get: state.get } },
  }),
}))

function selection(resourceId: string, defaults?: Record<string, unknown>, oneofKind: 'cloud' | 'local' | 'external' = 'cloud') {
  return {
    config: { capabilities: [{ capabilityContract: 'audio.synthesize', route: { oneofKind, cloud: { connectorRef: resourceId } }, ...(defaults ? { defaults } : {}) }] },
    effectiveSelections: [{ capabilityContract: 'audio.synthesize', state: 'ready', resource: { oneofKind } }],
  }
}

describe('nimi speech preset selection', () => {
  it('honors a voice selected in the shell model drawer speech slot defaults', async () => {
    state.get.mockResolvedValue(selection('route-shell', { voiceId: 'shell-voice' }))
    const scope = requireNimiScope()
    expect(await selectedNimiVoice(scope)).toEqual({ kind: 'preset_voice_id', presetVoiceId: 'shell-voice' })
    expect(state.get).toHaveBeenCalledWith({ slotId: 'speech' })
  })

  it('reads protobuf Struct fields defaults from the speech slot', async () => {
    state.get.mockResolvedValue(selection('route-struct', {
      fields: {
        presetVoiceId: { kind: { oneofKind: 'stringValue', stringValue: '  struct-voice  ' } },
      },
    }))
    const scope = requireNimiScope()
    expect(await selectedNimiVoice(scope)).toEqual({ kind: 'preset_voice_id', presetVoiceId: 'struct-voice' })
  })

  it('returns undefined when no speech slot default voice is configured or resource is external', async () => {
    const scope = requireNimiScope()
    state.get.mockResolvedValue({ config: null, effectiveSelections: [] })
    expect(await selectedNimiVoice(scope)).toBeUndefined()

    state.get.mockResolvedValue(selection('route-no-default'))
    expect(await selectedNimiVoice(scope)).toBeUndefined()

    state.get.mockResolvedValue(selection('route-external', { voiceId: 'external-voice' }, 'external'))
    expect(await selectedNimiVoice(scope)).toBeUndefined()
  })
})
