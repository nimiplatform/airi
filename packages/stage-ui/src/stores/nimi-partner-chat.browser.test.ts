import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'

import { bindNimiShell } from '../libs/nimi-session'
import { useNimiPartnerChatStore } from './nimi-partner-chat'
import { useNimiPartnersStore } from './nimi-partners'

it('keeps reply prefixes, one draft and one pending send across chat views and releases the transcript on disconnect', async () => {
  const pinia = setActivePinia(createPinia())
  const lifetime = new AbortController()
  const cancel = Promise.withResolvers<void>()
  const accepted = Promise.withResolvers<{ turnId: string }>()
  const send = vi.fn(() => accepted.promise)
  const scope = {
    signal: lifetime.signal,
    viewKey: 'test',
    features: { localAgents: true, agentManagement: true, modelSettings: false },
    client: {
      agents: { listReferences: async () => [{ agentBinding: 'partner-west', agentHandle: 'current-west', displayName: 'West', avatarUrl: null }] },
      conversation: {
        open: async () => ({ conversationAnchorId: 'west-conversation', activeTurnId: null }),
        subscribe: async () => ({
          async* [Symbol.asyncIterator]() {
            await cancel.promise
          },
          cancel: async () => cancel.resolve(),
        }),
        snapshot: async () => ({
          conversationAnchorId: 'west-conversation',
          throughSequence: '12',
          turns: [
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
  } as unknown as NimiAppScope
  const openCenter = vi.fn()
  const unbind = bindNimiShell(Object.assign(new EventTarget() as NimiShellElement, {
    session: {},
    openCenter,
    snapshot: {
      identity: { status: 'signed-in', viewKey: 'test', user: null, signal: lifetime.signal },
      runtime: { status: 'connected', scope },
    },
  }))
  try {
    const partners = useNimiPartnersStore(pinia)
    await vi.waitFor(() => expect(partners.state?.status).toBe('select-reference'))
    partners.binding = 'partner-west'
    const chat = useNimiPartnerChatStore()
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
  }
  finally {
    cancel.resolve()
    disposePinia(pinia)
    unbind()
    localStorage.removeItem('airi/nimi/selected-partner')
  }
})
