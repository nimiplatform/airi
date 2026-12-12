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

describe('useChatDraftHandover', () => {
  beforeEach(() => {
    mocks.takeDraft.mockReset()
    mocks.settleDraft.mockReset()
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

  it('carries a partner draft only to a window with the same partner selected', async () => {
    const lifetime = new AbortController()
    const scope = {
      features: { localAgents: true, agentManagement: false },
      signal: lifetime.signal,
      client: {
        agents: { listReferences: async () => [{ agentBinding: 'west', agentHandle: 'handle-west', displayName: 'West', avatarUrl: null }] },
        conversation: { open: async () => { throw new Error('Conversation offline') } },
      },
    } as unknown as NimiAppScope
    nimiSession.value = {} as NimiAppSession
    nimiSnapshot.value = {
      identity: { status: 'signed-in', user: null, signal: lifetime.signal, viewKey: 'owner' },
      runtime: { status: 'connected', scope },
    } as NimiAppSessionSnapshot
    onTestFinished(() => {
      lifetime.abort()
      nimiSession.value = undefined
      nimiSnapshot.value = undefined
      localStorage.removeItem('airi/nimi/selected-partner')
    })
    const restoreCharacter = vi.fn(async () => true)
    const pinia = await mountHandover({ snapshotDraft: async () => draft, restoreDraft: restoreCharacter })
    const partners = useNimiPartnersStore(pinia)
    partners.binding = 'west'
    const chat = useNimiPartnerChatStore(pinia)
    chat.draft = 'Which pier?'
    const collect = defineInvoke(mocks.context!, electronChatWindowCollectDraft)
    await expect(collect()).resolves.toEqual({ partnerBinding: 'west', text: 'Which pier?' })
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: 'east', text: 'Wrong partner' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(mocks.settleDraft).toHaveBeenLastCalledWith({ restored: false }))
    expect(chat.draft).toBe('Which pier?')
    mocks.takeDraft.mockResolvedValueOnce({ partnerBinding: 'west', text: 'Meet at the west pier' })
    mocks.context!.emit(electronChatWindowDraftOffered, undefined)
    await vi.waitFor(() => expect(chat.draft).toBe('Meet at the west pier'))
    expect(restoreCharacter).not.toHaveBeenCalled()
    lifetime.abort()
    await expect(collect()).resolves.toEqual({ partnerBinding: 'west', text: 'Meet at the west pier' })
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
