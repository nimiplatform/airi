import type { NimiAppScope } from '@nimiplatform/app-shell'

import type { AiriSlotId } from './nimi-session'

import { runRuntimeSpeechSynthesize, runRuntimeSpeechTranscribe } from '@nimiplatform/kit/features/generation/runtime'
import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app'

import { AIRI_AI_SLOTS, AIRI_APP_ID, nimiSpeechSlot, requireNimiScope } from './nimi-session'

function speechJob(scope: NimiAppScope, slotId: AiriSlotId, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, scope.signal])
  signal.throwIfAborted()
  return {
    appId: AIRI_APP_ID,
    surfaceId: 'airi-stage',
    scenarioId: crypto.randomUUID(),
    runtime: { ai: createNimiLocalAppRuntimeScenarioJobClient(scope.client.ai, { slotId }) },
    signal,
    observationSignal: signal,
  }
}

export async function speakWithNimi(scope: NimiAppScope, text: string, signal: AbortSignal) {
  const input = speechJob(scope, AIRI_AI_SLOTS.speech, signal)
  const slot = nimiSpeechSlot.value
  const voiceRef = slot?.voiceId && (slot.source === 'local' || slot.source === 'cloud')
    ? { kind: 'preset_voice_id' as const, presetVoiceId: slot.voiceId }
    : undefined
  input.signal.throwIfAborted()
  const result = await runRuntimeSpeechSynthesize({ ...input, text, voiceRef })
  input.signal.throwIfAborted()
  if (!result.ok)
    throw result.error
  const id = result.output.firstArtifact?.artifactId
  if (!id)
    throw new Error('Nimi returned no audio recording.')
  const audio = await scope.client.ai.artifacts.read(id)
  input.signal.throwIfAborted()
  return new Blob([new Uint8Array(audio.bytes)], { type: audio.mimeType })
}

type NimiTranscribeAudioMime = 'audio/wav' | 'audio/mpeg' | 'audio/flac'

function normalizeTranscribeAudioMime(rawType: string): NimiTranscribeAudioMime {
  const base = rawType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!base || base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave')
    return 'audio/wav'
  if (base === 'audio/mpeg' || base === 'audio/mp3')
    return 'audio/mpeg'
  if (base === 'audio/flac' || base === 'audio/x-flac')
    return 'audio/flac'
  throw new Error(`Unsupported Nimi transcription audio MIME type: ${rawType}`)
}

export async function transcribeWithNimi(file: Blob, signal: AbortSignal, scope = requireNimiScope()) {
  const input = speechJob(scope, AIRI_AI_SLOTS.transcribe, signal)
  const bytes = new Uint8Array(await file.arrayBuffer())
  input.signal.throwIfAborted()
  const mimeType = normalizeTranscribeAudioMime(file.type)
  const artifact = await scope.client.ai.artifacts.uploadStream({ body: bytes, mimeType, signal: input.signal })
  input.signal.throwIfAborted()
  const result = await runRuntimeSpeechTranscribe({
    ...input,
    mimeType,
    inputs: [{ role: 'source', ref: { artifactId: artifact.artifactId }, mediaKind: 'audio' }],
  })
  input.signal.throwIfAborted()
  if (!result.ok)
    throw result.error
  return { mode: 'generate' as const, text: result.output.text }
}
