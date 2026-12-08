import type { NimiAppScope } from '@nimiplatform/app-shell'

import { AIRI_AI_SLOTS } from './nimi-session'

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

async function speechSlotDefaultVoiceId(scope: NimiAppScope): Promise<string> {
  const config = await scope.client.aiConfig.get({ slotId: AIRI_AI_SLOTS.speech })
  scope.signal.throwIfAborted()
  const current = config.effectiveSelections.find(value => value.capabilityContract === 'audio.synthesize')
  if (current?.state !== 'ready' || !current.resource || current.resource.oneofKind === 'external')
    return ''
  const intent = config.config?.capabilities.find(value => value.capabilityContract === 'audio.synthesize')
  return readSlotDefaultVoiceId(intent?.defaults)
}

export async function selectedNimiVoice(scope: NimiAppScope) {
  const defaultVoiceId = await speechSlotDefaultVoiceId(scope)
  if (defaultVoiceId)
    return { kind: 'preset_voice_id' as const, presetVoiceId: defaultVoiceId }
  return undefined
}
