import type { NimiLocalAppTextTurnEvent, NimiLocalAppTextTurnInput } from '@nimiplatform/sdk/app'
import type { AssistantTurn, Conversation } from '@proj-airi/core-agent'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prepareNimiChat } from './nimi-chat'

const host = vi.hoisted(() => ({
  lifetime: new AbortController(),
  record: { slotId: 'main', revision: '1' } as { slotId: string, revision: string } | undefined,
  getConfig: vi.fn(),
  execute: vi.fn(),
  stream: vi.fn<(input: NimiLocalAppTextTurnInput) => Promise<AsyncIterable<NimiLocalAppTextTurnEvent> & { cancel: () => Promise<void> }>>(),
}))

vi.mock('./nimi-session', () => ({
  AIRI_AI_SLOTS: { chat: 'main', speech: 'speech', transcribe: 'transcribe' },
  requireNimiScope: () => ({
    signal: host.lifetime.signal,
    client: {
      aiConfig: { get: host.getConfig },
      ai: { text: { streamTurn: host.stream }, scenario: { execute: host.execute } },
    },
  }),
}))

const input: Conversation = { turns: [
  { type: 'system', id: 'card', authority: 'system', content: [{ type: 'text', text: 'Speak as the selected character.' }] },
  { type: 'user', id: 'question', content: [{ type: 'text', text: '你好' }] },
] }

function stream(events: NimiLocalAppTextTurnEvent[]) {
  return {
    async* [Symbol.asyncIterator]() {
      yield* events
    },
    cancel: vi.fn(async () => {}),
  }
}

describe('nimi character chat', () => {
  beforeEach(() => {
    host.lifetime = new AbortController()
    host.record = { slotId: 'main', revision: '1' }
    host.getConfig.mockReset()
    host.getConfig.mockImplementation(async () => ({
      revision: '1',
      record: host.record,
      effectiveSelections: [{ capabilityContract: 'text.generate', state: 'ready', resource: { oneofKind: 'local', local: { label: 'Selected model', loadoutRef: 'selected' } }, localLoadoutRevision: '1' }],
    }))
    host.stream.mockReset()
    host.execute.mockReset()
  })

  it('commits a typed reply with its selected model and replays it on the next turn', async () => {
    host.execute.mockResolvedValue({
      output: { type: 'text-generate', items: [{ type: 'text', text: 'Two boats remain.' }], finishReason: 'stop' },
    })
    const adapter = await prepareNimiChat(new AbortController().signal, 'sync')
    const replies: AssistantTurn[] = []
    await adapter.streamConversation(input, {
      requestCorrelation: { conversationId: 'session', turnId: 'reply' },
      onGeneratedTurn: (turn) => { replies.push(turn) },
    })

    expect(host.stream).not.toHaveBeenCalled()
    expect(host.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'text-generate' }),
      expect.objectContaining({ selection: expect.objectContaining({ slotId: 'main', expectedRevision: '1' }) }),
    )
    expect(replies[0].rounds[0].content).toEqual([{ type: 'text', text: 'Two boats remain.' }])
    await adapter.streamConversation({ turns: [...input.turns, ...replies, { type: 'user', id: 'next', content: [{ type: 'text', text: 'And then?' }] }] }, {})
    expect(host.execute.mock.calls[1][0].messages[2].turnItems).toEqual([
      { type: 'output', output: { type: 'text', text: 'Two boats remain.' } },
    ])
  })

  it('streams the selected character and replays its ordered native history on the following message', async () => {
    host.stream.mockImplementation(async () => stream([
      { type: 'reasoning-continuity', traceId: 'trace', sequence: '1', itemIndex: 0, carrier: { kind: 'test-reasoning', version: 1, payload: [35, 32] } },
      { type: 'delta', traceId: 'trace', sequence: '2', itemIndex: 1, text: '你' },
      { type: 'delta', traceId: 'trace', sequence: '3', itemIndex: 1, text: '好！' },
      { type: 'completed', traceId: 'trace', sequence: '4', finishReason: 'stop' },
    ]))
    const adapter = await prepareNimiChat(new AbortController().signal, 'stream')
    const text: string[] = []
    const replies: AssistantTurn[] = []
    await adapter.streamConversation(input, {
      requestCorrelation: { conversationId: 'session', turnId: 'reply' },
      onGeneratedTurn: (turn) => { replies.push(turn) },
      onStreamEvent: (event) => {
        if (event.type === 'text-delta')
          text.push(event.text)
      },
    })
    expect(host.getConfig).toHaveBeenCalledWith({ slotId: 'main' })
    expect(text).toEqual(['你', '好！'])
    expect(host.stream.mock.calls[0][0]).toMatchObject({
      selection: { slotId: 'main', expectedRevision: '1', expectedLocalLoadoutRef: 'selected', expectedLocalLoadoutRevision: '1' },
      messages: [{ role: 'system', text: 'Speak as the selected character.' }, { role: 'user', text: '你好' }],
    })
    expect(host.stream.mock.calls[0][0].tools).toBeUndefined()
    await adapter.streamConversation({ turns: [...input.turns, ...replies, { type: 'user', id: 'next', content: [{ type: 'text', text: '继续' }] }] }, {})
    expect(host.stream.mock.calls[1][0].messages[2].turnItems).toEqual([
      { type: 'output', output: { type: 'reasoning-continuity', carrier: { kind: 'test-reasoning', version: 1, payload: [35, 32] } } },
      { type: 'output', output: { type: 'text', text: '你好！' } },
    ])
  })

  it('uses the ready default slot when Home supplies no named configuration record', async () => {
    host.record = undefined
    host.stream.mockResolvedValue(stream([
      { type: 'delta', traceId: 'trace', sequence: '1', itemIndex: 0, text: '好' },
      { type: 'completed', traceId: 'trace', sequence: '2', finishReason: 'stop' },
    ]))
    const adapter = await prepareNimiChat(new AbortController().signal, 'stream')
    await adapter.streamConversation(input, {})
    expect(host.stream).toHaveBeenCalledOnce()
    expect(host.stream.mock.calls[0][0].selection).toEqual({ slotId: 'main' })
  })

  it('rejects an unavailable account default before starting a turn', async () => {
    host.getConfig.mockResolvedValueOnce({
      record: undefined,
      effectiveSelections: [{ capabilityContract: 'text.generate', state: 'blocked', reasons: ['No available route'] }],
    })
    await expect(prepareNimiChat(new AbortController().signal, 'stream')).rejects.toThrow('No available route')
    expect(host.stream).not.toHaveBeenCalled()
  })

  it('rejects an unsolicited tool call before storing a completed turn', async () => {
    host.stream.mockResolvedValue(stream([{ type: 'tool-call', traceId: 'trace', sequence: '1', itemIndex: 0, toolCall: { id: 'call', name: 'unexpected', arguments: {} } }]))
    const adapter = await prepareNimiChat(new AbortController().signal, 'stream')
    const completed = vi.fn()
    await expect(adapter.streamConversation(input, { onGeneratedTurn: completed })).rejects.toThrow('did not authorize tools')
    expect(completed).not.toHaveBeenCalled()
  })

  it('rejects a queued turn after its connection is replaced', async () => {
    const adapter = await prepareNimiChat(new AbortController().signal, 'stream')
    host.lifetime.abort()
    await expect(adapter.streamConversation(input, {})).rejects.toThrow()
    expect(host.stream).not.toHaveBeenCalled()
  })
})
