import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { nimiSession, nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnersStore } from '../stores/nimi-partners'
import { useNimiPartnerStage } from './use-nimi-partner-stage'

const references = ['west', 'east'].map(name => ({
  agentBinding: `binding-${name}`,
  agentHandle: `handle-${name}`,
  displayName: name,
  avatarUrl: null,
}))
const pinia = () => setActivePinia(createPinia())
let owner: ReturnType<typeof pinia>
let effects: ReturnType<typeof effectScope>

beforeEach(() => {
  localStorage.removeItem('airi/nimi/selected-partner')
  owner = pinia()
  effects = effectScope()
  nimiSession.value = {} as NimiAppSession
})
afterEach(() => {
  effects.stop()
  disposePinia(owner)
  nimiSession.value = undefined
  nimiSnapshot.value = undefined
  localStorage.removeItem('airi/nimi/selected-partner')
})

function connect(snapshot: ReturnType<typeof vi.fn>, readAsset: ReturnType<typeof vi.fn>, agentManagement = true) {
  const lifetime = new AbortController()
  const scope = {
    viewKey: 'test',
    features: { agentManagement, localAgents: true },
    signal: lifetime.signal,
    client: { agents: { listReferences: async () => references }, agentConfigure: { presentation: { snapshot, readAsset } } },
  } as unknown as NimiAppScope
  nimiSnapshot.value = {
    runtime: { status: 'connected', scope },
    identity: { status: 'signed-in', viewKey: scope.viewKey, signal: scope.signal, user: null },
  } as NimiAppSessionSnapshot
  return lifetime
}

describe('nimi partner stage', () => {
  it('keeps chat available without loading restricted partner settings', async () => {
    const snapshot = vi.fn()
    connect(snapshot, vi.fn(), false)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    expect(stage.value?.partner?.displayName).toBe('west')
    expect(partners.canManage).toBe(false)
    expect(snapshot).not.toHaveBeenCalled()
  })

  it.each(['live2d', 'vrm'] as const)('loads the selected %s file and releases its URL on session invalidation', async (kind) => {
    const bytes = Uint8Array.of(3, 7, 11)
    const fileName = kind === 'live2d' ? 'model.zip' : 'model.vrm'
    const readAsset = vi.fn().mockResolvedValue({ role: 'avatar', backendKind: kind, fileName: fileName.toUpperCase(), content: bytes, sha256: 'digest', mediaType: 'application/octet-stream' })
    const scope = connect(vi.fn().mockResolvedValue({ profile: { backendKind: kind, avatarAssetRef: 'asset-west' } }), readAsset)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    await vi.waitFor(() => expect(stage.value?.model?.renderer).toBe(kind))
    expect(readAsset).toHaveBeenCalledWith({ agentHandle: 'handle-west', assetRef: 'asset-west' })
    const model = stage.value!.model!
    expect(model.file.name).toBe(fileName)
    expect(new Uint8Array(await (await fetch(model.url)).arrayBuffer())).toEqual(bytes)
    scope.abort()
    expect(stage.value?.model).toBeUndefined()
    await expect(fetch(model.url)).rejects.toThrow()
  })

  it('keeps the selected partner visible when a previous model arrives late or the new partner has no appearance', async () => {
    const pending = Promise.withResolvers<object>()
    const readAsset = vi.fn(() => pending.promise)
    connect(vi.fn(async ({ agentHandle }) => ({
      profile: agentHandle === 'handle-west' ? { backendKind: 'vrm', avatarAssetRef: 'west' } : null,
    })), readAsset)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    await vi.waitFor(() => expect(readAsset).toHaveBeenCalledOnce())
    partners.binding = 'binding-east'
    pending.resolve({ role: 'avatar', backendKind: 'vrm', content: Uint8Array.of(1) })
    await vi.waitFor(() => expect(stage.value?.loading).toBe(false))
    expect(stage.value?.partner?.displayName).toBe('east')
    expect(stage.value?.model).toBeUndefined()
    partners.binding = ''
    expect(stage.value).toBeUndefined()
  })
})
