import { describe, expect, it, vi } from 'vitest'

import { requireNimiScope } from './nimi-session'
import { speakWithNimi, transcribeWithNimi } from './nimi-voice'

const model = vi.hoisted(() => ({
  lifetime: new AbortController(),
  synthesize: vi.fn(),
  speechSlot: { value: null as null | { voiceId?: string, source: string } },
  transcribe: vi.fn(),
  read: vi.fn(),
  upload: vi.fn(),
}))
vi.mock('./nimi-session', () => ({
  AIRI_APP_ID: 'io.github.nimiplatform.airi',
  nimiSpeechSlot: model.speechSlot,
  AIRI_AI_SLOTS: { chat: 'main', speech: 'speech', transcribe: 'transcribe' },
  requireNimiScope: () => ({ signal: model.lifetime.signal, client: { ai: { artifacts: { read: model.read, uploadStream: model.upload } } } }),
}))
vi.mock('@nimiplatform/kit/features/generation/runtime', () => ({
  runRuntimeSpeechSynthesize: model.synthesize,
  runRuntimeSpeechTranscribe: model.transcribe,
}))

describe('nimi character voice', () => {
  it('plays the bytes of the completed audio artifact with the selected preset', async () => {
    model.speechSlot.value = { voiceId: 'selected-voice', source: 'cloud' }
    model.synthesize.mockResolvedValueOnce({ ok: true, output: { firstArtifact: { artifactId: 'audio-1' } } })
    model.read.mockResolvedValueOnce({ bytes: new Uint8Array([4, 2]), mimeType: 'audio/wav' })
    const sound = await speakWithNimi(requireNimiScope(), '你好', new AbortController().signal)
    expect(model.synthesize).toHaveBeenCalledWith(expect.objectContaining({ text: '你好', voiceRef: { kind: 'preset_voice_id', presetVoiceId: 'selected-voice' } }))
    expect(model.read).toHaveBeenCalledWith('audio-1')
    expect(sound.type).toBe('audio/wav')
    expect([...new Uint8Array(await sound.arrayBuffer())]).toEqual([4, 2])
  })

  it.each([null, { source: 'local' }, { source: 'local-service', voiceId: 'unrelated' }])('leaves the voice to the selected model when there is no applicable preset (%o)', async (slot) => {
    model.speechSlot.value = slot
    model.synthesize.mockResolvedValueOnce({ ok: true, output: { firstArtifact: { artifactId: 'audio-2' } } })
    model.read.mockResolvedValueOnce({ bytes: new Uint8Array([1]), mimeType: 'audio/wav' })
    await speakWithNimi(requireNimiScope(), 'Hello', new AbortController().signal)
    expect(model.synthesize).toHaveBeenLastCalledWith(expect.objectContaining({ voiceRef: undefined }))
  })

  it('uploads the recording artifact and preserves the MIME type and final transcript', async () => {
    model.upload.mockResolvedValueOnce({ artifactId: 'rec-1' })
    model.transcribe.mockResolvedValueOnce({ ok: true, output: { text: '请坐。' } })
    const recording = new Blob([new Uint8Array([8, 6])], { type: 'audio/wav' })
    expect(await transcribeWithNimi(recording, new AbortController().signal)).toEqual({ mode: 'generate', text: '请坐。' })
    expect(model.upload).toHaveBeenCalledWith({ body: new Uint8Array([8, 6]), mimeType: 'audio/wav', signal: expect.any(AbortSignal) })
    expect(model.transcribe).toHaveBeenCalledWith(expect.objectContaining({
      mimeType: 'audio/wav',
      inputs: [{ role: 'source', ref: { artifactId: 'rec-1' }, mediaKind: 'audio' }],
    }))
  })

  it('does not submit a transcription if the session ends during upload', async () => {
    const lifetime = new AbortController()
    const upload = Promise.withResolvers<{ artifactId: string }>()
    model.upload.mockClear().mockReturnValueOnce(upload.promise)
    model.transcribe.mockClear()
    const recognition = transcribeWithNimi(new Blob(['audio']), new AbortController().signal, { ...requireNimiScope(), signal: lifetime.signal })
    await vi.waitFor(() => expect(model.upload).toHaveBeenCalledOnce())
    lifetime.abort()
    upload.resolve({ artifactId: 'old-recording' })
    await expect(recognition).rejects.toMatchObject({ name: 'AbortError' })
    expect(model.transcribe).not.toHaveBeenCalled()
  })

  it('drops a reply whose connection ended before the audio arrived', async () => {
    model.synthesize.mockResolvedValueOnce({ ok: true, output: { firstArtifact: { artifactId: 'old-audio' } } })
    const read = Promise.withResolvers<{ bytes: Uint8Array, mimeType: string }>()
    model.read.mockReturnValueOnce(read.promise)
    const sound = speakWithNimi(requireNimiScope(), '等待', new AbortController().signal)
    await vi.waitFor(() => expect(model.read).toHaveBeenCalledWith('old-audio'))
    model.lifetime.abort()
    read.resolve({ bytes: new Uint8Array([0]), mimeType: 'audio/wav' })
    await expect(sound).rejects.toMatchObject({ name: 'AbortError' })
  })
})
