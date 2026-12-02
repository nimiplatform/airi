import type { NimiAppScope } from '@nimiplatform/kit/core/app-session'

import { createNimiAppRecordStore } from '@nimiplatform/kit/core/app-record-storage'
import { literal, object, parse, string } from 'valibot'

const preference = object({ id: literal('read-aloud'), route: string(), voiceId: string() })

function voiceStore(scope: NimiAppScope) {
  return createNimiAppRecordStore(scope.client.storage.assets, 'airi/voice', value => parse(preference, value))
}

async function speechRoute(scope: NimiAppScope) {
  const config = await scope.client.aiConfig.get()
  scope.signal.throwIfAborted()
  const current = config.effectiveSelections.find(value => value.capabilityContract === 'audio.synthesize')
  if (current?.state !== 'ready' || !current.resource || current.resource.oneofKind === 'external')
    return ''
  const intent = config.config?.capabilities.find(value => value.capabilityContract === 'audio.synthesize')
  return intent ? JSON.stringify(intent.route) : ''
}

export async function readNimiVoicePresets(scope: NimiAppScope) {
  const route = await speechRoute(scope)
  if (!route)
    return { route, options: [], selected: '' }
  // Runtime enumerates presets for this App's captured audio.synthesize intent.
  const [catalog, saved] = await Promise.all([
    scope.client.aiConfig.listOptions({ kind: 'preset-voices' }),
    voiceStore(scope).read('read-aloud'),
  ])
  scope.signal.throwIfAborted()
  if (catalog.kind !== 'preset-voices')
    throw new Error('Nimi returned an unexpected voice catalog.')
  return { route, options: catalog.options, selected: saved?.route === route ? saved.voiceId : '' }
}

export async function saveNimiVoice(scope: NimiAppScope, route: string, voiceId: string) {
  if (!route || await speechRoute(scope) !== route)
    throw new Error('The speech model changed. Reopen its voice list.')
  scope.signal.throwIfAborted()
  await voiceStore(scope).write({ id: 'read-aloud', route, voiceId })
}

export async function selectedNimiVoice(scope: NimiAppScope) {
  const saved = await voiceStore(scope).read('read-aloud')
  scope.signal.throwIfAborted()
  if (!saved?.voiceId || await speechRoute(scope) !== saved.route)
    return undefined
  return { kind: 'preset_voice_id' as const, presetVoiceId: saved.voiceId }
}
