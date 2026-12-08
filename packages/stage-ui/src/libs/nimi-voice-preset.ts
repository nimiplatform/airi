import type { NimiAppScope } from '@nimiplatform/app-shell'

import { createNimiAppRecordStore } from '@nimiplatform/kit/core/app-record-storage'
import { literal, object, parse, string } from 'valibot'

import { AIRI_AI_SLOTS } from './nimi-session'

const preference = object({ id: literal('read-aloud'), route: string(), voiceId: string() })

function voiceStore(scope: NimiAppScope) {
  return createNimiAppRecordStore(scope.client.storage.assets, 'airi/voice', value => parse(preference, value))
}

function readSlotDefaultVoiceId(defaults: unknown): string {
  if (!defaults || typeof defaults !== 'object')
    return ''
  const record = defaults as Record<string, unknown>
  if ('fields' in record && record.fields && typeof record.fields === 'object') {
    const fields = record.fields as Record<string, { kind?: { oneofKind?: string, stringValue?: string } }>
    for (const key of ['voiceId', 'voice', 'presetVoiceId']) {
      const value = fields[key]?.kind?.oneofKind === 'stringValue' ? fields[key]?.kind?.stringValue : undefined
      if (typeof value === 'string' && value.trim())
        return value.trim()
    }
  }
  for (const key of ['voiceId', 'voice', 'presetVoiceId']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim())
      return value.trim()
  }
  return ''
}

async function speechSlotState(scope: NimiAppScope) {
  const config = await scope.client.aiConfig.get({ slotId: AIRI_AI_SLOTS.speech })
  scope.signal.throwIfAborted()
  const current = config.effectiveSelections.find(value => value.capabilityContract === 'audio.synthesize')
  if (current?.state !== 'ready' || !current.resource || current.resource.oneofKind === 'external')
    return { route: '', defaultVoiceId: '' }
  const intent = config.config?.capabilities.find(value => value.capabilityContract === 'audio.synthesize')
  return {
    route: intent ? JSON.stringify(intent.route) : '',
    defaultVoiceId: readSlotDefaultVoiceId(intent?.defaults),
  }
}

export async function readNimiVoicePresets(scope: NimiAppScope) {
  const { route, defaultVoiceId } = await speechSlotState(scope)
  if (!route)
    return { route, options: [], selected: '' }
  // Runtime enumerates presets for this App's captured audio.synthesize intent.
  const [catalog, saved] = await Promise.all([
    scope.client.aiConfig.listOptions({ kind: 'preset-voices', slotId: AIRI_AI_SLOTS.speech }),
    voiceStore(scope).read('read-aloud'),
  ])
  scope.signal.throwIfAborted()
  if (catalog.kind !== 'preset-voices')
    throw new Error('Nimi returned an unexpected voice catalog.')
  return {
    route,
    options: catalog.options,
    selected: saved?.route === route ? saved.voiceId : defaultVoiceId,
  }
}

export async function saveNimiVoice(scope: NimiAppScope, route: string, voiceId: string) {
  const current = await speechSlotState(scope)
  if (!route || current.route !== route)
    throw new Error('The speech model changed. Reopen its voice list.')
  scope.signal.throwIfAborted()
  await voiceStore(scope).write({ id: 'read-aloud', route, voiceId })
}

export async function selectedNimiVoice(scope: NimiAppScope) {
  const [saved, current] = await Promise.all([
    voiceStore(scope).read('read-aloud'),
    speechSlotState(scope),
  ])
  scope.signal.throwIfAborted()
  if (saved?.voiceId && current.route && current.route === saved.route)
    return { kind: 'preset_voice_id' as const, presetVoiceId: saved.voiceId }
  if (current.defaultVoiceId)
    return { kind: 'preset_voice_id' as const, presetVoiceId: current.defaultVoiceId }
  return undefined
}
