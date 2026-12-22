import type { NimiShellElement } from '@nimiplatform/app-shell'

import { bindNimiShell } from '@proj-airi/stage-ui/libs/nimi-session'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it, onTestFinished } from 'vitest'

import { useChatModelPrompt } from './use-chat-model-prompt'

it('asks for a model only when AIRI handles chat and can change its model', async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const lifetime = new AbortController()
  const chat = { source: 'unset', posture: 'not-configured' }
  const available = ['west', 'east']
  const scope = {
    features: { localAgents: true, modelSettings: true },
    signal: lifetime.signal,
    client: {
      agents: {
        listReferences: async () => available.map(name => ({
          displayName: name,
          agentBinding: name,
          agentHandle: `handle-${name}`,
          avatarUrl: null,
        })),
      },
    },
  }
  const shell = Object.assign(new EventTarget() as NimiShellElement, {
    session: {},
    snapshot: { identity: { status: 'signed-in' }, runtime: { status: 'connected', scope }, revoked: false, view: { viewKey: 'connection-1', scope } },
    getSlotState: (id: string) => id === 'main' ? { ...chat } : null,
  })
  const unbind = bindNimiShell(shell)
  onTestFinished(() => {
    lifetime.abort()
    unbind()
    disposePinia(pinia)
  })

  const partners = useNimiPartnersStore()
  const prompt = useChatModelPrompt()
  await partners.refresh()
  expect(prompt.value).toBe(true)
  partners.binding = 'west'
  expect(prompt.value).toBe(false)
  partners.binding = 'east'
  expect(prompt.value).toBe(false)
  available.pop()
  await partners.refresh()
  expect(prompt.value).toBe(true)
  partners.binding = 'west'
  expect(prompt.value).toBe(false)
  partners.binding = ''
  expect(prompt.value).toBe(true)

  Object.assign(chat, { source: 'cloud', posture: 'cloud-configured' })
  shell.dispatchEvent(new Event('nimi:slot-change'))
  expect(prompt.value).toBe(false)
  Object.assign(chat, { source: 'unset', posture: 'not-configured' })
  shell.dispatchEvent(new Event('nimi:slot-change'))
  expect(prompt.value).toBe(true)
  lifetime.abort()
  expect(prompt.value).toBe(false)
})
