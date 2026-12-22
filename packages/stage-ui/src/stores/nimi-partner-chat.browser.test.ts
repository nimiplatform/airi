import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it, onTestFinished, vi } from 'vitest'

import { bindNimiShell } from '../libs/nimi-session'
import { useNimiPartnerChatStore } from './nimi-partner-chat'
import { NIMI_PARTNER_BINDING_KEY, useNimiPartnersStore } from './nimi-partners'

const west = `agent_binding_${'w'.repeat(43)}`
const east = `agent_binding_${'e'.repeat(43)}`

function bindConversation() {
  const lifetime = new AbortController()
  const accepted = Promise.withResolvers<{ turnId: string }>()
  const send = vi.fn<NimiAppScope['client']['conversation']['send']>(() => accepted.promise)
  const admitted = new Set<string>()
  const anchor = { id: 'west-conversation' }
  const documents = new Map<string, unknown>()
  const readJson = vi.fn(async (path: string) => {
    if (!documents.has(path))
      throw Object.assign(new Error('No draft'), { code: 'not-found' })
    return { value: structuredClone(documents.get(path)) }
  })
  const writeJson = vi.fn(async (path: string, value: unknown) => {
    documents.set(path, structuredClone(value))
    return { value }
  })
  const scope = {
    signal: lifetime.signal,
    viewKey: 'connection-1',
    features: { localAgents: true, agentManagement: true, modelSettings: false },
    client: {
      storage: { readJson, writeJson },
      agents: {
        listReferences: async () => [
          { agentBinding: west, agentHandle: 'current-west', displayName: 'West', avatarUrl: null },
          { agentBinding: east, agentHandle: 'current-east', displayName: 'East', avatarUrl: null },
        ],
      },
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
  const shell = Object.assign(new EventTarget() as NimiShellElement, {
    session: {},
    openCenter,
    snapshot: {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', viewKey: 'identity-1', user: null, signal: lifetime.signal },
      runtime: { status: 'connected', scope },
      busy: 'none',
      issue: null,
      revoked: false,
      view: { viewKey: scope.viewKey, scope },
    },
  })
  const unbind = bindNimiShell(shell)
  onTestFinished(() => {
    lifetime.abort()
    unbind()
    localStorage.removeItem(NIMI_PARTNER_BINDING_KEY)
  })
  return { admitted, send, accepted, lifetime, openCenter, anchor, documents, readJson, writeJson, shell }
}

async function openWindow() {
  const pinia = setActivePinia(createPinia())
  onTestFinished(() => disposePinia(pinia))
  const partners = useNimiPartnersStore(pinia)
  if (!partners.binding)
    await vi.waitFor(() => expect(partners.state?.status).toBe('select-reference'))
  partners.binding = west
  const chat = useNimiPartnerChatStore(pinia)
  await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
  return { partners, chat }
}

it('restores only this partner’s draft after leaving the stage and reopening chat', async () => {
  const { send, documents } = bindConversation()
  const { partners, chat } = await openWindow()
  chat.draft = '  Wait for me  '
  partners.binding = ''
  expect(chat.draft).toBe('')
  partners.binding = east
  await vi.waitFor(() => expect(partners.state?.selectedReference?.agentBinding).toBe(east))
  expect(chat.draft).toBe('')
  chat.draft = 'East pier'
  partners.binding = west
  await vi.waitFor(() => expect(chat.draft).toBe('  Wait for me  '))
  const next = await openWindow()
  await vi.waitFor(() => expect(next.chat.draft).toBe('  Wait for me  '))
  expect(JSON.stringify([...documents])).not.toContain('current-west')
  expect(send).not.toHaveBeenCalled()
})

it('keeps the last keystroke when the writer leaves a slow save and returns', async () => {
  const { writeJson, documents, send } = bindConversation()
  const { chat, partners } = await openWindow()
  const gate = Promise.withResolvers<void>()
  writeJson.mockImplementationOnce(async (path, value) => {
    await gate.promise
    documents.set(path, value)
    return { value }
  })
  chat.draft = 'West'
  await vi.waitFor(() => expect(writeJson).toHaveBeenCalledOnce())
  chat.draft = 'West pier'
  partners.binding = ''
  partners.binding = west
  gate.resolve()
  await vi.waitFor(() => expect(chat.draft).toBe('West pier'))
  expect(send).not.toHaveBeenCalled()
})

it('keeps a new conversation separate when the partner stays the same', async () => {
  const { anchor, send } = bindConversation()
  const { partners, chat } = await openWindow()
  chat.draft = 'At the pier'
  anchor.id = 'station'
  await partners.refresh()
  await vi.waitFor(() => expect(partners.state?.conversationAnchorId).toBe('station'))
  expect(chat.draft).toBe('')
  chat.draft = 'At the station'
  anchor.id = 'west-conversation'
  await partners.refresh()
  await vi.waitFor(() => expect(chat.draft).toBe('At the pier'))
  expect(send).not.toHaveBeenCalled()
})

it('does not copy a retyped draft into a new conversation while the old send is uncertain', async () => {
  const { anchor, send } = bindConversation()
  const { partners, chat } = await openWindow()
  chat.draft = 'Last ferry'
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  chat.draft = ' Last ferry '
  anchor.id = 'station'
  await partners.refresh()
  await vi.waitFor(() => expect(chat.previousChat).toBe(true))
  const next = await openWindow()
  expect(next.chat.draft).toBe('')
  expect(send).toHaveBeenCalledOnce()
})

it('never sends a message when the request ID cannot be saved', async () => {
  const { writeJson, send } = bindConversation()
  const { chat } = await openWindow()
  chat.draft = 'West pier'
  await vi.waitFor(() => expect(writeJson).toHaveBeenCalledOnce())
  writeJson.mockRejectedValueOnce(new Error('No space'))
  await chat.send()
  expect(send).not.toHaveBeenCalled()
  expect(chat.unsaved).toBe(true)
  expect(chat.collectDraft().submission).toBeUndefined()
  expect(chat.draft).toBe('West pier')
  await chat.retrySave()
  expect(chat.unsaved).toBe(false)
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce({ turnId: 'accepted' })
  await chat.send()
  expect(send).toHaveBeenCalledOnce()
  const next = await openWindow()
  expect(next.chat.draft).toBe('')
})

it('keeps edits made during a slow load, even if the author clears the text', async () => {
  const { readJson, send } = bindConversation()
  const delayed = Promise.withResolvers<{ value: unknown }>()
  readJson.mockReturnValueOnce(delayed.promise)
  const { chat } = await openWindow()
  chat.draft = 'New words'
  chat.draft = ''
  delayed.resolve({ value: { version: 1, draft: 'Old words' } })
  await vi.waitFor(() => expect(chat.restoring).toBe(false))
  expect(chat.draft).toBe('')
  expect(send).not.toHaveBeenCalled()
})

it('checks a saved request after a restart and lets the user retry it with the original ID', async () => {
  const { send } = bindConversation()
  const { chat } = await openWindow()
  chat.draft = 'West pier'
  send.mockRejectedValueOnce(new Error('Receipt unavailable'))
  await chat.send()
  const next = await openWindow()
  await vi.waitFor(() => expect(next.chat.draft).toBe('West pier'))
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce({ turnId: 'accepted' })
  await next.chat.send()
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
  const reopened = await openWindow()
  expect(reopened.chat.draft).toBe('')
})

it('keeps an unedited request on the same ID after a window switch and a restart', async () => {
  const { send } = bindConversation()
  const { chat } = await openWindow()
  const { chat: destination } = await openWindow()
  chat.draft = 'Last ferry'
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  await expect(destination.restoreDraft(chat.collectDraft(), destination.revision)).resolves.toBe(true)
  const reopened = await openWindow()
  await vi.waitFor(() => expect(reopened.chat.draft).toBe('Last ferry'))
  expect(reopened.chat.needsChoice).toBe(false)
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce({ turnId: 'accepted' })
  await reopened.chat.send()
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
})

it('does not store a draft in a different account after a delayed read', async () => {
  const { lifetime, readJson, documents, writeJson } = bindConversation()
  const delayed = Promise.withResolvers<{ value: unknown }>()
  readJson.mockReturnValueOnce(delayed.promise)
  const { chat } = await openWindow()
  chat.draft = 'Local draft'
  lifetime.abort()
  delayed.resolve({ value: { version: 1, draft: 'Earlier draft' } })
  await vi.waitFor(() => expect(chat.restoring).toBe(false))
  expect(chat.draft).toBe('Local draft')
  expect(chat.canSend).toBe(false)
  expect(documents.size).toBe(0)
  expect(writeJson).not.toHaveBeenCalled()
})

it('never starts a send after losing its partner while saving the ID', async () => {
  const { send, writeJson, documents } = bindConversation()
  const { chat, partners } = await openWindow()
  chat.draft = 'West pier'
  await vi.waitFor(() => expect(writeJson).toHaveBeenCalledOnce())
  const gate = Promise.withResolvers<void>()
  writeJson.mockImplementationOnce(async (path, value) => {
    await gate.promise
    documents.set(path, value)
    return { value }
  })
  const saving = chat.send()
  await vi.waitFor(() => expect(writeJson).toHaveBeenCalledTimes(2))
  partners.binding = east
  gate.resolve()
  await saving
  expect(send).not.toHaveBeenCalled()
  partners.binding = west
  await vi.waitFor(() => expect(chat.draft).toBe('West pier'))
  expect(chat.collectDraft().submission).toBeUndefined()
})

it.each([true, false])('only consumes the original text after a confirmed request, repeated=%s', async (repeated) => {
  const { admitted, send, writeJson } = bindConversation()
  const { chat } = await openWindow()
  chat.draft = 'West pier'
  send.mockRejectedValueOnce(new Error('No receipt'))
  await chat.send()
  admitted.add(send.mock.calls[0][0].requestId)
  if (repeated) {
    const before = writeJson.mock.calls.length
    chat.draft = ''
    chat.draft = 'West pier'
    await vi.waitFor(() => expect(writeJson.mock.calls.length).toBeGreaterThan(before))
  }
  const next = await openWindow()
  await vi.waitFor(() => expect(next.chat.restoring).toBe(false))
  expect(next.chat.draft).toBe(repeated ? 'West pier' : '')
  expect(next.chat.collectDraft().submission).toBeUndefined()
  expect(send).toHaveBeenCalledOnce()
})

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

it('clears private partner draft on revocation and explicit sign-out while preserving it on transient disconnect', async () => {
  const { shell } = bindConversation()
  const initialScope = shell.snapshot.view?.scope
  const { partners, chat } = await openWindow()
  chat.draft = 'Private note'

  // Transient disconnect on Desktop (view === null, signed-in identity retained) preserves the draft.
  const transientDisconnected = {
    ...shell.snapshot,
    runtime: { status: 'disconnected' as const },
    view: null,
  }
  Object.assign(shell, { snapshot: transientDisconnected })
  shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
    detail: { scope: null, viewKey: null, retained: false, reason: 'transient-disconnect' },
  }))
  shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: transientDisconnected } }))
  expect(partners.state).toBeUndefined()
  expect(chat.draft).toBe('Private note')

  // Reconnecting with a new scope.viewKey ('connection-2') under the same identity ('identity-1') preserves the draft.
  const reconnectedScope = { ...initialScope!, signal: new AbortController().signal, viewKey: 'connection-2' }
  const reconnected = {
    ...shell.snapshot,
    runtime: { status: 'connected' as const, scope: reconnectedScope },
    view: { viewKey: reconnectedScope.viewKey, scope: reconnectedScope },
  }
  Object.assign(shell, { snapshot: reconnected })
  shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
    detail: { scope: reconnectedScope, viewKey: 'connection-2', retained: false, reason: 'connected' },
  }))
  shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: reconnected } }))
  expect(chat.draft).toBe('Private note')

  // Revocation without a diagnostic issue clears private draft immediately.
  const revoked = {
    ...shell.snapshot,
    revoked: true,
    issue: null,
    view: null,
  }
  Object.assign(shell, { snapshot: revoked })
  shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
    detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
  }))
  shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: revoked } }))
  expect(chat.draft).toBe('')
  expect(partners.state).toBeUndefined()

  // Re-connect cleanly (new scope.viewKey 'connection-3'), type a private draft, then explicitly sign out -> clears draft!
  const reconnectedScope2 = { ...initialScope!, signal: new AbortController().signal, viewKey: 'connection-3' }
  const reconnected2 = {
    webView: null,
    pendingRevocation: false,
    identity: { status: 'signed-in' as const, viewKey: 'identity-2', user: null, signal: reconnectedScope2.signal },
    runtime: { status: 'connected' as const, scope: reconnectedScope2 },
    busy: 'none' as const,
    issue: null,
    revoked: false,
    view: { viewKey: reconnectedScope2.viewKey, scope: reconnectedScope2 },
  }
  Object.assign(shell, { snapshot: reconnected2 })
  shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
    detail: { scope: reconnectedScope2, viewKey: 'connection-3', retained: false, reason: 'connected' },
  }))
  shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: reconnected2 } }))
  chat.draft = 'Draft before explicit sign-out'
  expect(chat.draft).toBe('Draft before explicit sign-out')

  const signedOut = {
    webView: null,
    pendingRevocation: false,
    identity: { status: 'signed-out' as const },
    runtime: { status: 'disconnected' as const, reason: 'signed-out' as const },
    busy: 'none' as const,
    issue: null,
    revoked: false,
    view: null,
  }
  Object.assign(shell, { snapshot: signedOut })
  shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: signedOut } }))
  expect(chat.draft).toBe('')
  expect(partners.state).toBeUndefined()
})
