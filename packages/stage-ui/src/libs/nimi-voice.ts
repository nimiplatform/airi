import type { NimiAppScope } from '@nimiplatform/kit/core/app-session'

import { runRuntimeSpeechSynthesize, runRuntimeSpeechTranscribe } from '@nimiplatform/kit/features/generation/runtime'
import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app'

import { requireNimiScope } from './nimi-session'
import { selectedNimiVoice } from './nimi-voice-preset'

function speechJob(scope: NimiAppScope, requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, scope.signal])
  signal.throwIfAborted()
  return {
    appId: 'io.github.nimiplatform.airi',
    surfaceId: 'airi-stage',
    scenarioId: crypto.randomUUID(),
    runtime: { ai: createNimiLocalAppRuntimeScenarioJobClient(scope.client.ai) },
    signal,
    observationSignal: signal,
  }
}

export async function speakWithNimi(scope: NimiAppScope, text: string, signal: AbortSignal) {
  const input = speechJob(scope, signal)
  const voiceRef = await selectedNimiVoice(scope)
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

export async function transcribeWithNimi(file: Blob, signal: AbortSignal, scope = requireNimiScope()) {
  const input = speechJob(scope, signal)
  const bytes = new Uint8Array(await file.arrayBuffer())
  input.signal.throwIfAborted()
  const result = await runRuntimeSpeechTranscribe({ ...input, audio: { type: 'bytes', bytes, mimeType: file.type } })
  input.signal.throwIfAborted()
  if (!result.ok)
    throw result.error
  return { mode: 'generate' as const, text: result.output.text }
}
