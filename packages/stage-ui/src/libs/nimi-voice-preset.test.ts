import { describe, expect, it, vi } from 'vitest'

import { requireNimiScope } from './nimi-session'
import { readNimiVoicePresets, saveNimiVoice, selectedNimiVoice } from './nimi-voice-preset'

const state = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}))

vi.mock('./nimi-session', () => ({
  AIRI_AI_SLOTS: { chat: 'main', speech: 'speech', transcribe: 'transcribe' },
  requireNimiScope: () => ({
    signal: new AbortController().signal,
    client: { storage: { assets: {} }, aiConfig: { get: state.get, listOptions: state.list } },
  }),
}))

vi.mock('@nimiplatform/kit/core/app-record-storage', () => ({
  createNimiAppRecordStore: () => ({ read: state.read, write: state.write }),
}))

function selection(resourceId: string, defaults?: Record<string, unknown>) {
  return {
    config: { capabilities: [{ capabilityContract: 'audio.synthesize', route: { oneofKind: 'cloud', cloud: { connectorRef: resourceId } }, ...(defaults ? { defaults } : {}) }] },
    effectiveSelections: [{ capabilityContract: 'audio.synthesize', state: 'ready', resource: { oneofKind: 'cloud' } }],
  }
}

describe('nimi speech preset selection', () => {
  it('uses the authorized speech catalog and limits a saved choice to that exact route', async () => {
    state.get.mockResolvedValue(selection('route-a'))
    state.list.mockResolvedValue({ kind: 'preset-voices', options: [{ voiceId: 'catalog-choice', name: 'Selected voice', supportedLangs: ['zh'] }] })
    state.read.mockResolvedValue(null)
    const scope = requireNimiScope()
    const picker = await readNimiVoicePresets(scope)
    expect(state.get).toHaveBeenCalledWith({ slotId: 'speech' })
    expect(state.list).toHaveBeenCalledWith({ kind: 'preset-voices', slotId: 'speech' })
    expect(picker.options[0].name).toBe('Selected voice')
    await saveNimiVoice(scope, picker.route, picker.options[0].voiceId)
    state.read.mockResolvedValue(state.write.mock.calls[0][0])
    expect(await selectedNimiVoice(scope)).toEqual({ kind: 'preset_voice_id', presetVoiceId: 'catalog-choice' })
    state.get.mockResolvedValue(selection('route-b'))
    expect(await selectedNimiVoice(scope)).toBeUndefined()
    await expect(saveNimiVoice(scope, picker.route, 'catalog-choice')).rejects.toThrow('model changed')
  })

  it('honors a voice selected in the shell model drawer slot defaults', async () => {
    state.get.mockResolvedValue(selection('route-shell', { voiceId: 'shell-voice' }))
    state.read.mockResolvedValue(null)
    const scope = requireNimiScope()
    expect(await selectedNimiVoice(scope)).toEqual({ kind: 'preset_voice_id', presetVoiceId: 'shell-voice' })
  })

  it('leaves an unselected voice to the model default and skips discovery for an unconfigured route', async () => {
    state.list.mockClear()
    state.read.mockResolvedValue(null)
    state.get.mockResolvedValue({ config: null, effectiveSelections: [] })
    const scope = requireNimiScope()
    expect(await selectedNimiVoice(scope)).toBeUndefined()
    expect(await readNimiVoicePresets(scope)).toEqual({ route: '', selected: '', options: [] })
    expect(state.list).not.toHaveBeenCalled()
  })
})
