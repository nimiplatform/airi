import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it, onTestFinished, vi } from 'vitest'

import { bindNimiShell } from '../libs/nimi-session'
import { useNimiPartnerChatStore } from './nimi-partner-chat'
import { NIMI_PARTNER_BINDING_KEY, useNimiPartnersStore } from './nimi-partners'

function bindConversation() {
  const lifetime = new AbortController()
  const accepted = Promise.withResolvers<{ turnId: string }>()
  const send = vi.fn<NimiAppScope['client']['conversation']['send']>(() => accepted.promise)
  const admitted = new Set<string>()
  const anchor = { id: 'west-conversation' }
  const scope = {
    signal: lifetime.signal,
    viewKey: 'test',
    features: { localAgents: true, agentManagement: true, modelSettings: false },
    client: {
      agents: { listReferences: async () => [{ agentBinding: 'partner-west', agentHandle: 'current-west', displayName: 'West', avatarUrl: null }] },
      conversation: {
        open: async () => ({ conversationAnchorId: anchor.id, activeTurnId: null }),
        subscribe: async () => {
          const ended = Promise.withResolvers<IteratorReturnResult<undefined>>()
          return {
            [Symbol.asyncIterator]: () => ({ next: () => ended.promise }),
            cancel: async () => ended.resolve({ done: true, value: undefined }),
          }
        },
        snapshot: async () => ({
          conversationAnchorId: anchor.id,
          throughSequence: '12',
          turns: [
            ...Array.from(admitted, requestId => ({ requestId, turnId: requestId, origin: 'user', status: 'completed', terminalReason: 'stop' })),
            { turnId: 'turn', origin: 'user', status: 'completed', terminalReason: 'stop' },
            { turnId: 'stopped', origin: 'user', status: 'interrupted', terminalReason: 'user_cancel' },
            { turnId: 'failed', origin: 'user', status: 'failed', reasonCode: 'AI_STREAM_BROKEN' },
          ],
          actions: [],
          voices: [],
          truncatedBefore: false,
          state: { textTurnId: null, freeContactEnabled: false, maxFollowUpTurns: 8, pendingFollowUp: null },
          messages: [
            { messageId: 'note', turnId: 'turn', role: 'assistant', partial: false, parts: [{ kind: 'text', text: 'West pier at dusk' }] },
            { messageId: 'prefix', turnId: 'stopped', role: 'assistant', partial: true, parts: [{ kind: 'text', text: 'The tide was' }] },
            { messageId: 'fragment', turnId: 'failed', role: 'assistant', partial: true, parts: [{ kind: 'text', text: 'The tide was' }] },
          ],
        }),
        send,
      },
    },
  }
  const openCenter = vi.fn()
  const unbind = bindNimiShell(Object.assign(new EventTarget() as NimiShellElement, {
    session: {},
    openCenter,
    snapshot: {
      identity: { status: 'signed-in', viewKey: 'test', user: null, signal: lifetime.signal },
      runtime: { status: 'connected', scope },
    },
  }))
  onTestFinished(() => {
    lifetime.abort()
    unbind()
    localStorage.removeItem(NIMI_PARTNER_BINDING_KEY)
  })
  return { admitted, send, accepted, lifetime, openCenter, anchor }
}

async function openWindow() {
  const pinia = setActivePinia(createPinia())
  onTestFinished(() => disposePinia(pinia))
  const partners = useNimiPartnersStore(pinia)
  if (!partners.binding)
    await vi.waitFor(() => expect(partners.state?.status).toBe('select-reference'))
  partners.binding = 'partner-west'
  const chat = useNimiPartnerChatStore(pinia)
  await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
  return { partners, chat }
}

it.each([
  { change: 'retyping', edits: ['', '你好'] },
  { change: 'adding spaces', edits: [' 你好 '] },
  { change: 'rewriting', edits: ['明天见'] },
])('keeps the next draft after $change when the other window finds the old receipt', async ({ edits }) => {
  const { admitted, send } = bindConversation()
  const { chat } = await openWindow()
  const { chat: destination } = await openWindow()
  const input = chat.inputEvents['onUpdate:modelValue']
  input('你好')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  const first = send.mock.calls[0][0].requestId
  admitted.add(first)
  for (const text of edits)
    input(text)
  const incoming = chat.collectDraft()
  await expect(destination.restoreDraft(incoming, destination.revision)).resolves.toBe(true)
  expect(destination.draft).toBe(edits.at(-1))
  expect(destination.collectDraft().submission).toBeUndefined()
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce({ turnId: 'next-turn' })
  await destination.send()
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1][0].requestId).not.toBe(first)
  expect(destination.draft).toBe('')
})

it('clears only an unchanged draft when the receiving window confirms delivery', async () => {
  const { admitted, send } = bindConversation()
  const { chat } = await openWindow()
  const { chat: destination } = await openWindow()
  chat.inputEvents['onUpdate:modelValue'](' 你好 ')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  const first = send.mock.calls[0][0].requestId
  admitted.add(first)
  await expect(destination.restoreDraft(chat.collectDraft(), destination.revision)).resolves.toBe(true)
  expect(destination.draft).toBe('')
  expect(destination.collectDraft().submission).toBeUndefined()
  expect(send).toHaveBeenCalledOnce()
})

it('reuses the request ID only for an explicit retry of the unchanged draft', async () => {
  const { send } = bindConversation()
  const { chat } = await openWindow()
  const { chat: destination } = await openWindow()
  chat.inputEvents['onUpdate:modelValue'](' 你好 ')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  const original = send.mock.calls[0][0]
  await expect(destination.restoreDraft(chat.collectDraft(), destination.revision)).resolves.toBe(true)
  const input = destination.inputEvents
  input.onCompositionstart()
  input.onCompositionend()
  expect(destination.draft).toBe(' 你好 ')
  expect(send).toHaveBeenCalledOnce()
  send.mockRejectedValueOnce(new Error('No receipt'))
  await destination.send()
  expect(send.mock.calls[1][0]).toEqual(original)
  input['onUpdate:modelValue']('')
  input['onUpdate:modelValue'](' 你好 ')
  expect(send).toHaveBeenCalledTimes(2)
  await destination.send()
  expect(send).toHaveBeenCalledTimes(2)
  expect(destination.canRetry).toBe(true)
  send.mockResolvedValueOnce({ turnId: 'next-turn' })
  await destination.sendAsNew()
  expect(send.mock.calls[2][0].requestId).not.toBe(original.requestId)
  expect(send.mock.calls[2][0].parts).toEqual([{ kind: 'text', text: '你好' }])
  expect(destination.draft).toBe('')
})

it.each([
  { edits: ['', '你好'] },
  { edits: [' 你好 '] },
])('requires a choice after $edits while the first message is unconfirmed', async ({ edits }) => {
  const { send } = bindConversation()
  const { chat } = await openWindow()
  const { chat: destination } = await openWindow()
  const input = chat.inputEvents['onUpdate:modelValue']
  input('你好')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  const first = send.mock.calls[0][0]
  for (const text of edits)
    input(text)
  expect(chat.canSend).toBe(false)
  expect(chat.canSendAsNew).toBe(true)
  await chat.send()
  expect(send).toHaveBeenCalledOnce()
  await expect(destination.restoreDraft(chat.collectDraft(), destination.revision)).resolves.toBe(true)
  expect(destination.draft).toBe(edits.at(-1))
  expect(destination.canRetry).toBe(true)
  expect(destination.canSendAsNew).toBe(true)
  await destination.send()
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce({ turnId: 'original' })
  await destination.retry()
  expect(send.mock.calls[1][0]).toEqual(first)
  expect(destination.draft).toBe(edits.at(-1))
  expect(destination.canRetry).toBe(false)
  expect(destination.canSend).toBe(true)
})

it('never retries the old request in a different chat even after a matching edit', async () => {
  const { send, anchor } = bindConversation()
  const { chat, partners } = await openWindow()
  const input = chat.inputEvents['onUpdate:modelValue']
  input('West pier')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  anchor.id = 'new-chat'
  await partners.refresh()
  await vi.waitFor(() => expect(partners.state?.conversationAnchorId).toBe(anchor.id))
  input('West pier ')
  expect(chat.previousChat).toBe(true)
  expect(chat.canRetry).toBe(false)
  await chat.retry()
  await chat.send()
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce({ turnId: 'new-turn' })
  await chat.sendAsNew()
  expect(send.mock.calls[1][0].requestId).not.toBe(send.mock.calls[0][0].requestId)
  expect(send.mock.calls[1][0].conversationAnchorId).toBe(anchor.id)
})

it('keeps new input through a late retry result and disables both choices after disconnect', async () => {
  const { send, accepted, lifetime } = bindConversation()
  const { chat } = await openWindow()
  const input = chat.inputEvents
  input['onUpdate:modelValue']('West pier')
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  input['onUpdate:modelValue'](' West pier')
  input.onCompositionstart()
  await chat.retry()
  await chat.sendAsNew()
  expect(send).toHaveBeenCalledOnce()
  input.onCompositionend()
  const retry = chat.retry()
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  lifetime.abort()
  accepted.resolve({ turnId: 'original' })
  await retry
  await chat.retry()
  await chat.sendAsNew()
  expect(send).toHaveBeenCalledTimes(2)
  expect(chat.draft).toBe(' West pier')
  expect(chat.canRetry).toBe(false)
  expect(chat.canSendAsNew).toBe(false)
})

it('keeps reply prefixes, one draft and one pending send across chat views and releases the transcript on disconnect', async () => {
  const { lifetime, send, accepted, openCenter } = bindConversation()
  const { partners, chat } = await openWindow()
  await vi.waitFor(() => expect(partners.state?.messages[0]?.text).toBe('West pier at dusk'))
  expect(partners.state?.messages).toMatchObject([
    { role: 'assistant', kind: 'text', text: 'West pier at dusk', status: 'complete' },
    { role: 'assistant', kind: 'text', text: 'The tide was', status: 'canceled' },
    { role: 'assistant', kind: 'text', text: 'The tide was', status: 'error' },
  ])
  chat.draft = 'Which pier?'
  partners.manageSelected()
  expect(openCenter).toHaveBeenCalledExactlyOnceWith({ section: 'agents', agentHandle: 'current-west' })
  expect(chat.draft).toBe('Which pier?')
  send.mockRejectedValueOnce(new Error('Receipt unavailable'))
  await chat.send()
  expect(chat.draft).toBe('Which pier?')
  expect(send).toHaveBeenCalledOnce()
  const original = send.mock.calls[0]
  send.mockClear()
  const pending = chat.send()
  const remounted = useNimiPartnerChatStore()
  expect(remounted.draft).toBe('Which pier?')
  expect(remounted.canSend).toBe(false)
  await remounted.send()
  expect(send.mock.calls[0]).toEqual(original)
  expect(send).toHaveBeenCalledExactlyOnceWith({
    agentHandle: 'current-west',
    conversationAnchorId: 'west-conversation',
    requestId: expect.any(String),
    parts: [{ kind: 'text', text: 'Which pier?' }],
  })
  lifetime.abort()
  expect(partners.state?.messages).toBeUndefined()
  partners.manageSelected()
  expect(openCenter).toHaveBeenCalledOnce()
  accepted.resolve({ turnId: 'next-turn' })
  await pending
  expect(chat.draft).toBe('Which pier?')
  partners.binding = ''
  expect(chat.draft).toBe('')
})
