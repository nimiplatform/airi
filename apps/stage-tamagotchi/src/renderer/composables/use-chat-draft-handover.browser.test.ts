import type { createContext } from '@moeru/eventa'
import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'

import type { CharacterChatDraft, ChatDraftHandover } from '../../shared/eventa'

import { defineInvoke } from '@moeru/eventa'
import { nimiSession, nimiSnapshot } from '@proj-airi/stage-ui/libs/nimi-session'
import { useNimiPartnerChatStore } from '@proj-airi/stage-ui/stores/nimi-partner-chat'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { createPinia, disposePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { defineComponent } from 'vue'

import { electronChatWindowCollectDraft, electronChatWindowDraftOffered, electronChatWindowTakeDraft } from '../../shared/eventa'
import { useChatDraftHandover } from './use-chat-draft-handover'

const mocks = vi.hoisted(() => ({
  context: undefined as ReturnType<typeof createContext> | undefined,
  takeDraft: vi.fn<() => Promise<ChatDraftHandover | undefined>>(),
  settleDraft: vi.fn<(result: { restored: boolean }) => Promise<void>>(),
}))

// NOTICE:
// The draft handover talks to the Electron main process. The doubles answer
// for it: an in-memory Eventa context stands in for the IPC channel, and the
// take and settle invokes are recorded.
// Removal condition: browser tests running inside an Electron renderer.
vi.mock('@proj-airi/electron-vueuse', async () => {
  const { createContext } = await import('@moeru/eventa')
  mocks.context = createContext()
  return {
    getElectronEventaContext: () => mocks.context,
    useElectronEventaInvoke: (event: unknown) => event === electronChatWindowTakeDraft ? mocks.takeDraft : mocks.settleDraft,
  }
})

const westBinding = `agent_binding_${'w'.repeat(43)}`
const eastBinding = `agent_binding_${'e'.repeat(43)}`
const draft: ChatDraftHandover = { sessionId: 'session', text: 'unsent', attachments: [] }

async function mountHandover(composer: { snapshotDraft: () => Promise<CharacterChatDraft | undefined>, restoreDraft: (draft: CharacterChatDraft) => Promise<boolean> }) {
  const pinia = createPinia()
  const screen = await render(defineComponent({
    setup() {
      useChatDraftHandover(composer)
      return () => null
    },
  }), { global: { plugins: [pinia] } })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return pinia
}

type Conversation = NimiAppScope['client']['conversation']
type ListPartners = NimiAppScope['client']['agents']['listReferences']
type Partner = Awaited<ReturnType<ListPartners>>[number]

function partnerReference(agentBinding: string, handle: string): Partner {
  return {
    agentBinding,
    agentHandle: handle as Partner['agentHandle'],
    activityAgentRef: agentBinding,
    displayName: agentBinding === westBinding ? 'West' : 'East',
    avatarUrl: null,
  }
}

async function partnerWindow(listReferences: ListPartners = async () => [partnerReference(westBinding, 'current')], anchor = () => 'pier') {
  const lifetime = new AbortController()
  const receipts = vi.fn<() => Promise<{ requestId: string }[]>>(async () => [])
  const send = vi.fn<Conversation['send']>(async () => ({ turnId: 'next-turn' }))
  const conversation: Pick<Conversation, 'open' | 'subscribe' | 'snapshot' | 'send'> = {
    open: async () => ({ conversationAnchorId: anchor(), activeTurnId: null }),
    subscribe: async () => {
      const ended = Promise.withResolvers<IteratorReturnResult<undefined>>()
      return {
        [Symbol.asyncIterator]: () => ({ next: () => ended.promise }),
        cancel: async () => ended.resolve({ done: true, value: undefined }),
      }
    },
    snapshot: async () => ({
      conversationAnchorId: anchor(),
      throughSequence: '0',
      turns: (await receipts()).map(({ requestId }) => ({
        requestId,
        turnId: 'earlier',
        origin: 'user',
        status: 'completed',
        terminalReason: 'stop',
        inputTurnId: null,
        retryOfTurnId: null,
        canRegenerate: false,
        phase: null,
        message: null,
        reasonCode: null,
      })),
      messages: [],
      actions: [],
      voices: [],
      truncatedBefore: false,
      state: { textTurnId: null, freeContactEnabled: false, maxFollowUpTurns: 8, pendingFollowUp: null },
    }),
    send,
  }
  const drafts = new Map<string, unknown>()
  const scope = {
    features: { localAgents: true, agentManagement: false, modelSettings: false },
    signal: lifetime.signal,
    viewKey: 'owner',
    client: {
      agents: { listReferences },
      conversation,
      storage: {
        readJson: async (path: string) => {
          if (!drafts.has(path))
            throw Object.assign(new Error('No draft'), { code: 'not-found' })
          return { value: structuredClone(drafts.get(path)) }
        },
        writeJson: async (path: string, value: unknown) => {
          drafts.set(path, structuredClone(value))
          return { value }
        },
      },
    },
  } as NimiAppScope
  nimiSession.value = {} as NimiAppSession
  nimiSnapshot.value = {
    identity: { status: 'signed-in', user: null, signal: lifetime.signal, viewKey: 'owner' },
    runtime: { status: 'connected', scope },
    revoked: false,
    view: { viewKey: scope.viewKey, scope },
  } as NimiAppSessionSnapshot
  onTestFinished(() => {
    lifetime.abort()
    nimiSession.value = undefined
    nimiSnapshot.value = undefined
    localStorage.removeItem('airi/nimi/selected-partner')
  })
  const restoreCharacter = vi.fn(async () => true)
  const pinia = await mountHandover({ snapshotDraft: async () => undefined, restoreDraft: restoreCharacter })
  const partners = useNimiPartnersStore(pinia)
  partners.binding = westBinding
  const chat = useNimiPartnerChatStore(pinia)
  await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledOnce())
  return { partners, chat, send, receipts, lifetime, restoreCharacter }
}

describe('useChatDraftHandover', () => {
  beforeEach(() => {
    mocks.takeDraft.mockReset()
    mocks.settleDraft.mockReset()
  })

  it('keeps input typed while the destination resolves its partner', async () => {
    const partner = partnerReference(westBinding, 'new-west')
    const references = Promise.withResolvers<typeof partner[]>()
    const { chat } = await partnerWindow(() => references.promise)
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: westBinding, conversationAnchorId: 'pier', text: 'Earlier draft' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.takeDraft).toHaveBeenCalledTimes(2))
    chat.draft = 'New note'
    references.resolve([partner])
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(2))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false })
    expect(chat.draft).toBe('New note')
  })

  it('keeps the original request when a different window retries an unconfirmed message', async () => {
    let handle = 'first-west'
    const { chat, partners, send } = await partnerWindow(async () => [partnerReference(westBinding, handle)])
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    chat.draft = 'Next ferry?'
    send.mockRejectedValueOnce(new Error('No receipt'))
    await chat.send()
    expect(send).toHaveBeenCalledOnce()
    const original = send.mock.calls[0][0]
    const collect = defineInvoke(mocks.context!, electronChatWindowCollectDraft)
    const transferred = await collect()
    partners.binding = ''
    handle = 'second-west'
    await partners.refresh()
    partners.binding = westBinding
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    await vi.waitFor(() => expect(chat.draft).toBe('Next ferry?'))
    mocks.takeDraft.mockResolvedValueOnce(transferred)
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(2))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: true })
    expect(chat.draft).toBe('Next ferry?')
    expect(send).toHaveBeenCalledOnce()
    await chat.send()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual({ ...original, agentHandle: 'second-west' })
  })

  it('waits for an active send to finish before moving the draft to the next editor', async () => {
    const { chat, send, partners } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const response = Promise.withResolvers<{ turnId: string }>()
    send.mockImplementationOnce(() => response.promise)
    chat.draft = 'Meet at the west pier'
    const sending = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    const collect = defineInvoke(mocks.context!, electronChatWindowCollectDraft)
    const next = collect()
    response.resolve({ turnId: 'accepted' })
    await sending
    await expect(next).resolves.toEqual({ partnerBinding: westBinding, conversationAnchorId: 'pier', text: '' })
    expect(send).toHaveBeenCalledOnce()
  })

  it('checks a transferred request without sending it again', async () => {
    const { partners, chat, send, receipts } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    receipts.mockResolvedValueOnce([{ requestId: 'request' }])
    mocks.takeDraft.mockResolvedValueOnce({
      partnerBinding: westBinding,
      conversationAnchorId: 'pier',
      text: 'Next ferry?',
      submission: { requestId: 'request' },
    })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(2))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: true })
    expect(receipts).toHaveBeenCalledTimes(2)
    expect(chat.draft).toBe('')
    expect(chat.canSend).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('leaves an unconfirmed submission in its conversation when the destination anchor changes', async () => {
    const { partners, chat, send } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    chat.draft = 'Different conversation'
    mocks.takeDraft.mockResolvedValueOnce({
      partnerBinding: westBinding,
      conversationAnchorId: 'other',
      text: 'Next ferry?',
      submission: { requestId: 'request' },
    })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(2))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false })
    expect(chat.draft).toBe('Different conversation')
    expect(send).not.toHaveBeenCalled()
  })

  it('discards a late lookup if the writer edits and clears the destination in the meantime', async () => {
    const { partners, chat, send, receipts } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const lookup = Promise.withResolvers<{ requestId: string }[]>()
    receipts.mockImplementationOnce(() => lookup.promise)
    mocks.takeDraft.mockResolvedValueOnce({
      partnerBinding: westBinding,
      conversationAnchorId: 'pier',
      text: 'Next ferry?',
      submission: { requestId: 'request' },
    })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(receipts).toHaveBeenCalledTimes(2))
    chat.draft = 'New note'
    chat.draft = ''
    lookup.resolve([])
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(2))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false })
    expect(chat.draft).toBe('')
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps a send pending across reference refreshes and reuses its ID after an uncertain result', async () => {
    const { partners, chat, send } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const receipt = Promise.withResolvers<{ turnId: string }>()
    send.mockImplementationOnce(() => receipt.promise)
    chat.draft = 'Next ferry?'
    const sending = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    const original = send.mock.calls[0][0]

    await partners.refresh()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    expect(chat.sending).toBe(true)
    expect(chat.canSend).toBe(false)
    await chat.send()
    expect(send).toHaveBeenCalledOnce()

    receipt.reject(new Error('Receipt unavailable'))
    await sending
    expect(chat.sending).toBe(false)
    expect(chat.draft).toBe('Next ferry?')
    await chat.send()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual(original)
  })

  it('lets a new session retry the same request without accepting a late reply from its predecessor', async () => {
    const { partners, chat, send } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const first = Promise.withResolvers<{ turnId: string }>()
    const second = Promise.withResolvers<{ turnId: string }>()
    send.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    chat.draft = 'West pier'
    const original = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())

    const snapshot = nimiSnapshot.value!
    if (!snapshot.view?.scope)
      throw new Error('Expected a connected partner session')
    const next = new AbortController()
    onTestFinished(() => next.abort())
    const scope = { ...snapshot.view.scope, signal: next.signal }
    nimiSnapshot.value = {
      ...snapshot,
      runtime: { status: 'connected', scope },
      view: { viewKey: scope.viewKey, scope },
    }
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    expect(chat.sending).toBe(false)
    expect(send).toHaveBeenCalledOnce()
    const retry = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0])
    first.resolve({ turnId: 'accepted' })
    await original
    expect(chat.sending).toBe(true)
    expect(chat.draft).toBe('West pier')
    second.resolve({ turnId: 'accepted' })
    await retry
    expect(chat.sending).toBe(false)
    expect(chat.draft).toBe('')
  })

  it('releases the old send on a partner switch without letting its late reply unlock a new send', async () => {
    let anchor = 'west-pier'
    const { partners, chat, send } = await partnerWindow(async () => [
      partnerReference(westBinding, 'west-handle'),
      partnerReference(eastBinding, 'east-handle'),
    ], () => anchor)
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const first = Promise.withResolvers<{ turnId: string }>()
    const second = Promise.withResolvers<{ turnId: string }>()
    send.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    chat.draft = 'West pier'
    const west = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    anchor = 'east-pier'
    partners.binding = eastBinding
    expect(chat.sending).toBe(false)
    expect(chat.draft).toBe('')

    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    chat.draft = 'East pier'
    const east = chat.send()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0]).toMatchObject({ conversationAnchorId: 'east-pier', agentHandle: 'east-handle' })
    expect(send.mock.calls[1][0].requestId).not.toBe(send.mock.calls[0][0].requestId)
    first.resolve({ turnId: 'west-turn' })
    await west
    expect(chat.sending).toBe(true)
    expect(chat.draft).toBe('East pier')
    second.resolve({ turnId: 'east-turn' })
    await east
    expect(chat.sending).toBe(false)
    expect(chat.draft).toBe('')
  })

  it('asks for a new send when the same partner starts a different chat', async () => {
    let anchor = 'pier'
    const { chat, partners, send } = await partnerWindow(undefined, () => anchor)
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    chat.draft = 'Next ferry?'
    send.mockRejectedValueOnce(new Error('Receipt unavailable'))
    await chat.send()
    const first = send.mock.calls[0][0]
    anchor = 'station'
    await partners.refresh()
    await vi.waitFor(() => expect(partners.state?.conversationAnchorId).toBe('station'))
    expect(chat.draft).toBe('Next ferry?')
    expect(chat.previousChat).toBe(true)
    expect(chat.canSend).toBe(false)
    await chat.send()
    expect(send).toHaveBeenCalledOnce()
    await chat.sendAsNew()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0].requestId).not.toBe(first.requestId)
    expect(send.mock.calls[1][0]).toMatchObject({ conversationAnchorId: 'station', parts: [{ kind: 'text', text: 'Next ferry?' }] })
    expect(chat.draft).toBe('')
  })

  it('drops late composition events after the partner or account changes', async () => {
    const { chat, partners, send } = await partnerWindow(async () => [
      partnerReference(westBinding, 'west-handle'),
      partnerReference(eastBinding, 'east-handle'),
    ])
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    const earlier = chat.inputEvents
    earlier['onUpdate:modelValue']('Good')
    earlier.onCompositionstart()
    expect(chat.canSend).toBe(false)
    expect(() => chat.collectDraft()).toThrow(/composing/)
    partners.binding = eastBinding
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    earlier.onCompositionend()
    earlier['onUpdate:modelValue']('Good night')
    expect(chat.draft).toBe('')
    const current = chat.inputEvents
    current['onUpdate:modelValue']('New note')
    expect(chat.draft).toBe('New note')
    const identity = nimiSnapshot.value!.identity
    if (identity.status !== 'signed-in')
      throw new Error('Expected a signed-in partner session')
    nimiSnapshot.value = { ...nimiSnapshot.value!, identity: { ...identity, viewKey: 'next-owner' } }
    current['onUpdate:modelValue']('Late note')
    expect(chat.draft).toBe('')
    expect(chat.canSend).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('reports a failed restore, so the switch keeps the previous window', async () => {
    mocks.takeDraft.mockResolvedValue(draft)
    await mountHandover({ snapshotDraft: async () => undefined, restoreDraft: async () => false })

    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledWith({ restored: false }))
  })

  it('hands the composer draft to a switch that closes this window', async () => {
    mocks.takeDraft.mockResolvedValue(undefined)
    await mountHandover({ snapshotDraft: async () => draft, restoreDraft: async () => true })

    const collectDraft = defineInvoke(mocks.context!, electronChatWindowCollectDraft)
    await expect(collectDraft()).resolves.toEqual(draft)
  })

  it('carries a partner draft only to the same partner and conversation', async () => {
    const { partners, chat, restoreCharacter, lifetime } = await partnerWindow()
    await vi.waitFor(() => expect(partners.state?.status).toBe('ready'))
    chat.draft = 'Which pier?'
    const collect = defineInvoke(mocks.context!, electronChatWindowCollectDraft)
    await expect(collect()).resolves.toEqual({ partnerBinding: westBinding, conversationAnchorId: 'pier', text: 'Which pier?' })
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: eastBinding, conversationAnchorId: 'pier', text: 'Wrong partner' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false }))
    expect(chat.draft).toBe('Which pier?')
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: westBinding, conversationAnchorId: 'station', text: 'Other chat' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(3))
    expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false })
    expect(chat.draft).toBe('Which pier?')
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: westBinding, conversationAnchorId: 'pier', text: 'Meet at the west pier' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(chat.draft).toBe('Meet at the west pier'))
    expect(restoreCharacter).not.toHaveBeenCalled()
    lifetime.abort()
    chat.draft = 'Still at the pier'
    await expect(collect()).resolves.toEqual({ partnerBinding: westBinding, conversationAnchorId: 'pier', text: 'Still at the pier' })
  })

  // A switch can move the chat to a window that is already open, such as the window of the saved mode while the
  // fullscreen chat shows.
  it('takes a draft that a switch offers after the page mounted', async () => {
    mocks.takeDraft.mockResolvedValueOnce(undefined).mockResolvedValueOnce(draft)
    const restoreDraft = vi.fn(async () => true)
    await mountHandover({ snapshotDraft: async () => undefined, restoreDraft })
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenCalledTimes(1))
    expect(restoreDraft).not.toHaveBeenCalled()

    mocks.context!.emit(electronChatWindowDraftOffered, undefined)

    await vi.waitFor(() => expect(restoreDraft).toHaveBeenCalledWith(draft))
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: true }))
    expect(mocks.settleDraft).toHaveBeenCalledTimes(2)
  })
})
