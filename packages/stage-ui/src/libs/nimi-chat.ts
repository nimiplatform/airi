import type { NimiAppScope } from '@nimiplatform/app-shell'
import type { NimiMessage, NimiMessagePart, NimiTextOutputItem } from '@nimiplatform/sdk/contracts'
import type { Conversation, NimiHistoryItem, StreamOptions } from '@proj-airi/core-agent'

import { decodeBase64 } from '@moeru/std/base64'
import { createNimiLocalAppTextModel } from '@nimiplatform/sdk/ai'
import { conversationToChatMessages } from '@proj-airi/core-agent'

import { inlineConversationAssets } from './chat-assets'
import { AIRI_AI_SLOTS, requireNimiScope } from './nimi-session'

/** Restore only the selected route's native transcript. Other models see portable text history. */
function restoreItem(item: NimiHistoryItem): NimiTextOutputItem {
  return item.type === 'reasoning-continuity'
    ? { type: item.type, carrier: { ...item.carrier, payload: Uint8Array.from(item.carrier.payload) } }
    : item
}

async function projectMessages(conversation: Conversation, scope: NimiAppScope, route: string, signal: AbortSignal) {
  const messages: NimiMessage[] = []
  const history = await inlineConversationAssets(conversation)
  for (const turn of history.turns) {
    signal.throwIfAborted()
    const native = turn.type === 'assistant' && turn.rounds.length === 1 && turn.rounds[0].continuation
    if (native && native.protocol === 'nimi' && native.scope === route) {
      messages.push({ role: 'assistant', content: [], turnItems: native.data.map(item => ({ type: 'output', output: restoreItem(item) })) })
      continue
    }

    for (const message of conversationToChatMessages({ turns: [turn] })) {
      if (message.role === 'tool' || (message.role === 'assistant' && message.tool_calls?.length)) {
        // An earlier tool run is history. Replaying it must never grant a new invocation.
        messages.push({ role: 'user', content: [{ type: 'text', text: `Recorded tool activity: ${JSON.stringify(message)}` }] })
        continue
      }
      const parts: NimiMessagePart[] = []
      if (typeof message.content === 'string') {
        parts.push({ type: 'text', text: message.content })
      }
      else {
        for (const part of message.content ?? []) {
          if (part.type === 'text' || part.type === 'refusal') {
            parts.push({ type: 'text', text: part.type === 'text' ? part.text : part.refusal })
            continue
          }
          let bytes: Uint8Array
          let mimeType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'audio/wav' | 'audio/mpeg'
          if (part.type === 'image_url') {
            const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(part.image_url.url)
            if (!match)
              throw new Error('Attach a PNG, JPEG, GIF, or WebP image to send it through Nimi.')
            mimeType = match[1] as typeof mimeType
            bytes = decodeBase64(match[2])
          }
          else if (part.type === 'input_audio') {
            mimeType = part.input_audio.format === 'wav' ? 'audio/wav' : 'audio/mpeg'
            bytes = decodeBase64(part.input_audio.data)
          }
          else {
            throw new Error('This attachment format is unavailable in Nimi chat.')
          }

          signal.throwIfAborted()
          const artifact = await scope.client.ai.artifacts.uploadStream({ body: bytes, mimeType, signal })
          parts.push({ type: 'artifact-ref', artifactId: artifact.artifactId, mediaType: mimeType })
        }
      }

      if (message.role === 'assistant') {
        messages.push({ role: 'assistant', content: [], turnItems: parts.map((part) => {
          if (part.type !== 'text')
            throw new Error('This assistant attachment cannot be replayed through Nimi.')
          return { type: 'output', output: { type: 'text', text: part.text } }
        }) })
      }
      else {
        messages.push({ role: message.role === 'developer' ? 'system' : message.role, content: parts })
      }
    }
  }
  return messages
}

/** Capture model selection and connection lifetime before the turn enters AIRI's session queue. */
export async function prepareNimiChat(requestSignal: AbortSignal, executionMode: 'sync' | 'stream') {
  const scope = requireNimiScope()
  const signal = AbortSignal.any([scope.signal, requestSignal])
  const config = await scope.client.aiConfig.get({ slotId: AIRI_AI_SLOTS.chat })
  signal.throwIfAborted()
  const selection = config.effectiveSelections.find(entry => entry.capabilityContract === 'text.generate')
  const route = selection?.resource
  if (selection?.state !== 'ready' || !route)
    throw new Error(selection?.reasons.join(', ') || 'Select a ready chat model in Nimi.')

  const slotId = config.record?.slotId ?? AIRI_AI_SLOTS.chat
  const modelSelection = config.record
    ? {
        slotId,
        expectedRevision: config.revision,
        ...(route.oneofKind === 'local' && selection.localLoadoutRevision
          ? { expectedLocalLoadoutRef: route.local.loadoutRef, expectedLocalLoadoutRevision: selection.localLoadoutRevision }
          : {}),
      }
    : undefined
  const native = createNimiLocalAppTextModel(scope.client.ai, {
    executionMode,
    slotId,
    ...(modelSelection ? { selection: modelSelection } : {}),
  })
  const routeKey = JSON.stringify([slotId, config.revision, route, selection.localLoadoutRevision, executionMode])
  const model = route.oneofKind === 'local'
    ? route.local.label
    : route.oneofKind === 'cloud' ? route.cloud.target.label : route.external.target.displayName

  async function streamConversation(conversation: Conversation, options: StreamOptions) {
    const turnSignal = options.abortSignal ? AbortSignal.any([signal, options.abortSignal]) : signal
    const messages = await projectMessages(conversation, scope, routeKey, turnSignal)
    turnSignal.throwIfAborted()
    const events = await native.streamText!({ messages, signal: turnSignal, parameters: { temperature: options.temperature, topP: options.topP } })
    const items: NimiHistoryItem[] = []
    for await (const event of events) {
      turnSignal.throwIfAborted()
      if (event.type === 'text-delta' || event.type === 'reasoning-summary-delta') {
        const index = event.itemIndex ?? items.length
        const type = event.type === 'text-delta' ? 'text' : 'reasoning-summary'
        const prior = items[index]
        items[index] = { type, text: (prior?.type === type ? prior.text : '') + event.text }
        await options.onStreamEvent?.({ type: event.type === 'text-delta' ? 'text-delta' : 'reasoning-delta', text: event.text })
      }
      else if (event.type === 'reasoning-continuity') {
        items[event.itemIndex] = { type: event.type, carrier: { ...event.carrier, payload: Array.from(event.carrier.payload) } }
      }
      else if (event.type === 'tool-call' || event.type === 'tool-approval-request' || event.type === 'tool-result') {
        throw new Error('This Nimi conversation did not authorize tools.')
      }
      else if (event.type === 'error') {
        throw new Error(event.message)
      }
      else if (event.type === 'done') {
        if (event.finishReason !== 'stop' && event.finishReason !== 'length')
          throw new Error(`Nimi chat ended with ${event.finishReason}.`)
        if (options.onGeneratedTurn && options.requestCorrelation) {
          const id = options.requestCorrelation.turnId
          await options.onGeneratedTurn({
            type: 'assistant',
            id,
            status: 'completed',
            rounds: [{
              id: `${id}/0`,
              modelCall: { model, finishReason: event.finishReason },
              content: items.flatMap(item => item.type === 'text' ? [{ type: 'text' as const, text: item.text }] : []),
              continuation: { scope: routeKey, protocol: 'nimi', data: items },
              toolInvocations: [],
              projectionIssues: [],
            }],
          })
        }
        if (event.usage) {
          await options.onUsage?.({ source: 'reported', inputTokens: event.usage.promptTokens, outputTokens: event.usage.completionTokens, totalTokens: event.usage.totalTokens })
        }
        await options.onStreamEvent?.({ type: 'finish' })
      }
    }
  }

  return { model, signal, providerId: 'nimi', streamConversation, contextWindowTokens: selection.capabilityProfile?.contextWindowTokens }
}
