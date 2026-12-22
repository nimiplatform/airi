import type { NimiAppScope, NimiAppSession, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { nimiSession, nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnersStore } from '../stores/nimi-partners'
import { useSettingsStageModel } from '../stores/settings/stage-model'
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

function connect(snapshot: ReturnType<typeof vi.fn>, readAsset: ReturnType<typeof vi.fn>, agentManagement = true, receive?: ReturnType<typeof vi.fn>) {
  const lifetime = new AbortController()
  const scope = {
    viewKey: 'test',
    features: { agentManagement, localAgents: true },
    signal: lifetime.signal,
    client: { embodiment: { receive }, conversation: { open: async () => ({ conversationAnchorId: 'conversation' }) }, agents: { listReferences: async () => references }, agentConfigure: { presentation: { snapshot, readAsset } } },
  } as unknown as NimiAppScope
  nimiSnapshot.value = {
    runtime: { status: 'connected', scope },
    revoked: false,
    view: { viewKey: scope.viewKey, scope },
    identity: { status: 'signed-in', viewKey: scope.viewKey, signal: scope.signal, user: null },
  } as NimiAppSessionSnapshot
  return lifetime
}

describe('nimi partner stage', () => {
  it.each(['read', 'activation', 'recall', 'reconnect', 'device lock', 'hidden recall'])('keeps the window hidden after a late %s until Home asks again', async (edge) => {
    const recovering = edge === 'reconnect' || edge === 'hidden recall'
    const visible = ref(!recovering && edge !== 'device lock')
    const hideRevision = ref(0)
    const pending = Promise.withResolvers<void>()
    let active = recovering
    let recall = false
    const receive = vi.fn(async ({ action }) => {
      const reveal = action === 'poll' && recall
      if (action === 'activate')
        active = true
      if (action === 'hidden')
        recall = false
      if ((action === 'read' && (edge === 'read' || edge === 'device lock')) || (action === 'activate' && edge === 'activation') || reveal)
        await pending.promise
      return {
        state: active ? 'active' : 'prepare',
        displayId: 'original',
        revision: '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
        recall: reveal,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const show = vi.fn(async () => {
      visible.value = true
    })
    const report = vi.fn()
    vi.useFakeTimers()
    try {
      const stage = effects.run(() => useNimiPartnerStage({
        hideRevision: () => hideRevision.value,
        recall: show,
        visible: () => visible.value,
        mounted: () => true,
        muted: () => false,
        report,
      }))!
      await vi.advanceTimersByTimeAsync(0)
      if (edge === 'recall' || edge === 'hidden recall') {
        expect(show).toHaveBeenCalledTimes(recovering ? 0 : 1)
        show.mockClear()
        recall = true
        await vi.advanceTimersByTimeAsync(500)
      }
      visible.value = false
      if (edge !== 'reconnect')
        hideRevision.value++
      pending.resolve()
      await vi.advanceTimersByTimeAsync(500)
      expect(show).not.toHaveBeenCalled()
      expect(visible.value).toBe(false)
      expect(stage.value?.model?.id).toBe('nimi-original-9')
      expect(receive).toHaveBeenCalledWith({ action: 'hidden', displayId: 'original' })
      recall = true
      await vi.advanceTimersByTimeAsync(500)
      expect(show).toHaveBeenCalledOnce()
      expect(show).toHaveBeenCalledWith(hideRevision.value)
      expect(visible.value).toBe(true)
      expect(receive).toHaveBeenLastCalledWith({ action: 'visible', displayId: 'original' })
      expect(receive.mock.calls.filter(([request]) => request.action === 'read')).toHaveLength(1)
      expect(report).not.toHaveBeenCalled()
    }
    finally {
      pending.resolve()
      session.abort()
      vi.useRealTimers()
    }
  })

  it.each(['different partner', 'revoked session', 'released display'])('shows the current read-aloud preference until a %s', async (reason) => {
    const mounted = ref(false)
    const muted = ref(true)
    let active = false
    let quiet = true
    let autoplay = false
    let released = false
    const receive = vi.fn(async ({ action }) => {
      if (released)
        return { state: 'released', displayId: 'display-west' }
      if (action === 'activate')
        active = true
      return {
        state: active ? 'active' : 'prepare',
        displayId: 'display-west',
        revision: '3',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
        canPlay: false,
        voiceId: '',
        quiet,
        autoplay,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    vi.useFakeTimers()
    try {
      const stage = effects.run(() => useNimiPartnerStage({
        hideRevision: () => 0,
        recall: async () => {},
        visible: () => true,
        mounted: () => mounted.value,
        muted: () => muted.value,
        report: vi.fn(),
      }))!
      await vi.advanceTimersByTimeAsync(0)
      expect(stage.value?.readAloud).toBeUndefined()
      mounted.value = true
      expect(stage.value?.readAloud).toBe('quiet')
      muted.value = false
      quiet = false
      await vi.advanceTimersByTimeAsync(500)
      expect(stage.value?.readAloud).toBe('off')
      autoplay = true
      await vi.advanceTimersByTimeAsync(500)
      expect(stage.value?.readAloud).toBe('on')
      expect(stage.value?.voice).toBeUndefined()
      quiet = true
      await vi.advanceTimersByTimeAsync(500)
      expect(stage.value?.readAloud).toBe('quiet')
      if (reason === 'different partner') {
        useNimiPartnersStore().binding = references[1].agentBinding
      }
      else if (reason === 'revoked session') {
        session.abort()
      }
      else {
        released = true
        await vi.advanceTimersByTimeAsync(500)
        expect(stage.value?.model).toBeUndefined()
      }
      expect(stage.value?.readAloud).toBeUndefined()
    }
    finally {
      session.abort()
      vi.useRealTimers()
    }
  })

  it.each(['released', 'unrelated', 'user picked a character', 'user reopened', 'already visible'])('restores a hidden stage only for the matching release (%s)', async (reason) => {
    const visible = ref(reason === 'already visible')
    const hide = vi.fn(async () => {
      visible.value = false
    })
    let active = false
    const receive = vi.fn(async ({ action, displayId }) => {
      if (action === 'poll' && active)
        return { state: 'released', displayId: reason === 'unrelated' ? 'another-display' : displayId }
      if (action === 'activate')
        active = true
      if (action === 'release')
        return { state: 'released', displayId }
      return {
        state: active ? 'active' : 'prepare',
        displayId: 'original',
        revision: '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall: async () => {
        if (!visible.value) {
          visible.value = true
          return hide
        }
      },
      visible: () => visible.value,
      mounted: () => true,
      muted: () => true,
      report,
    }))
    try {
      await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ action: 'muted', displayId: 'original' }))
      if (reason === 'user picked a character')
        useNimiPartnersStore().binding = ''
      if (reason === 'user reopened') {
        visible.value = false
        visible.value = true
      }
      await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ action: 'release', displayId: 'original' }), { timeout: 2000 })
      expect(hide).toHaveBeenCalledTimes(reason === 'released' ? 1 : 0)
      expect(visible.value).toBe(reason !== 'released')
      expect(report).not.toHaveBeenCalled()
    }
    finally {
      session.abort()
    }
  })

  it.each(['playing', 'muted', 'hidden', 'hidden and muted', 'unmounted', 'failed', 'switched', 'closed'])('recalls the current window without a new handoff (%s)', async (outcome) => {
    const visible = ref(!outcome.startsWith('hidden'))
    const muted = outcome.endsWith('muted')
    const mounted = ref(true)
    const restored = Promise.withResolvers<void>()
    const restore = vi.fn(async () => {
      await restored.promise
      if (outcome === 'failed')
        throw new Error('Window restore failed.')
      visible.value = true
    })
    const actions: string[] = []
    let activated = false
    let recall = false
    const receive = vi.fn(async ({ action }) => {
      if (action !== 'poll')
        actions.push(action)
      if (action === 'activate')
        activated = true
      return {
        state: activated ? 'active' : 'prepare',
        displayId: 'original',
        revision: '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
        canPlay: true,
        autoplay: true,
        voiceId: activated && action === 'poll' ? 'speech' : '',
        recall: recall && action === 'poll',
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall: async () => {
        if (recall)
          await restore()
      },
      visible: () => visible.value,
      mounted: () => mounted.value,
      muted: () => muted,
      report,
    }))!
    try {
      const initial = !visible.value ? 'hidden' : muted ? 'muted' : 'visible'
      await vi.waitFor(() => expect(actions).toEqual(['read', 'activate', initial]))
      expect(stage.value?.visible).toBe(visible.value)
      if (outcome === 'playing' || outcome === 'failed')
        await vi.waitFor(() => expect(stage.value?.voice).toBeDefined(), { timeout: 2000 })
      const original = stage.value?.model
      const speech = stage.value?.voice
      actions.length = 0
      recall = true
      await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce(), { timeout: 2000 })
      if (outcome === 'switched')
        useNimiPartnersStore().binding = 'binding-east'
      if (outcome === 'closed')
        session.abort()
      if (outcome === 'unmounted')
        mounted.value = false
      restored.resolve()
      if (outcome === 'failed') {
        await vi.waitFor(() => expect(report).toHaveBeenCalledWith('Window restore failed.'))
      }
      else if (outcome === 'switched' || outcome === 'closed') {
        await vi.waitFor(() => expect(restore).toHaveResolvedTimes(1))
        expect(actions).toEqual([])
        expect(report).not.toHaveBeenCalled()
        return
      }
      else {
        const final = !mounted.value ? 'hidden' : muted ? 'muted' : 'visible'
        await vi.waitFor(() => expect(actions).toEqual([final]))
        expect(report).not.toHaveBeenCalled()
      }
      expect(stage.value?.model).toBe(original)
      expect(stage.value?.visible).toBe(visible.value)
      expect(stage.value?.voice).toBe(speech)
      expect(speech?.signal.aborted).not.toBe(true)
      expect(stage.value?.partner?.agentHandle).toBe('handle-west')
      expect(actions).not.toContain('release')
    }
    finally {
      session.abort()
      restored.resolve()
    }
  })

  it.each(['temporary', 'denied', 'unrelated receipt'])('keeps the new partner when the old stop acknowledgement fails (%s)', async (failure) => {
    let requested = 'west'
    let current = ''
    const released: string[] = []
    const receive = vi.fn(async ({ action, displayId }) => {
      if (action === 'release') {
        released.push(displayId)
        if (released.length === 1) {
          if (failure === 'unrelated receipt')
            return { state: 'released', displayId: 'other' }
          throw Object.assign(new Error('The stop is unconfirmed.'), {
            retryable: true,
            reasonCode: failure === 'denied' ? 'LOCAL_APP_ACCESS_DENIED' : 'RUNTIME_UNAVAILABLE',
          })
        }
        return { state: 'released', displayId }
      }
      if (action === 'activate')
        current = displayId
      if (action === 'poll' && current === requested && !displayId)
        return { state: 'idle' }
      return {
        state: requested === current ? 'active' : 'prepare',
        displayId: requested,
        revision: '7',
        agentHandle: `handle-${requested}`,
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    const recall = vi.fn(async () => {})
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall,
      visible: () => true,
      mounted: () => true,
      muted: () => false,
      report,
    }))!
    await vi.waitFor(() => expect(stage.value?.partner?.displayName).toBe('west'))
    requested = 'east'
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ action: 'poll', displayId: 'east' }), { timeout: 2200 })
    expect(stage.value?.model?.id).toBe('nimi-east-7')
    expect(stage.value?.partner?.displayName).toBe('east')
    expect(recall).toHaveBeenCalledTimes(2)
    expect(released).toEqual(failure === 'temporary' ? ['west', 'west'] : ['west'])
    if (failure !== 'temporary')
      expect(report).toHaveBeenCalledOnce()
    session.abort()
  })

  it.each(['retryable', 'unknown outcome'])('recovers an accepted activation by polling the same display once (%s)', async (kind) => {
    let accepted = false
    const receive = vi.fn(async ({ action, displayId }) => {
      if (action === 'activate') {
        accepted = true
        throw Object.assign(new Error('Lost activation reply'), kind === 'retryable'
          ? { retryable: true }
          : { retryable: false, interruption: { cause: 'runtime-restart', resubmitDisposition: 'outcome-uncertain' } })
      }
      if (action === 'poll' && accepted && displayId !== 'original')
        return { state: 'idle' }
      return {
        state: accepted ? 'active' : 'prepare',
        displayId: 'original',
        revision: '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall: vi.fn(async () => {}),
      visible: () => true,
      mounted: () => true,
      muted: () => false,
      report,
    }))!
    await vi.waitFor(() => expect(stage.value?.model?.id).toBe('nimi-original-9'))
    expect(receive).toHaveBeenCalledWith({ action: 'poll', displayId: 'original' })
    expect(receive.mock.calls.filter(([request]) => request.action === 'activate')).toHaveLength(1)
    expect(receive).not.toHaveBeenCalledWith({ action: 'reject', displayId: 'original' })
    expect(report).not.toHaveBeenCalled()
    session.abort()
  })

  it.each(['still preparing', 'other display', 'different work', 'session closed'])('does not adopt an unconfirmed activation (%s)', async (outcome) => {
    let attempted = false
    const checking = Promise.withResolvers<void>()
    const checked = Promise.withResolvers<void>()
    const receive = vi.fn(async ({ action, displayId }) => {
      if (action === 'activate') {
        attempted = true
        throw Object.assign(new Error('Lost activation reply'), { retryable: true })
      }
      if (action === 'release' || action === 'reject')
        return { state: 'released', displayId }
      const verifying = attempted && action === 'poll' && displayId === 'original'
      if (verifying) {
        checking.resolve()
        await checked.promise
      }
      return {
        state: verifying && outcome !== 'still preparing' && outcome !== 'other display' ? 'active' : 'prepare',
        displayId: verifying && outcome === 'other display' ? 'unrelated' : 'original',
        revision: verifying && outcome === 'different work' ? '10' : '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const recall = vi.fn(async () => {})
    const report = vi.fn()
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall,
      visible: () => true,
      mounted: () => true,
      muted: () => false,
      report,
    }))!
    await checking.promise
    if (outcome === 'session closed')
      session.abort()
    checked.resolve()
    if (outcome === 'session closed') {
      await vi.waitFor(() => expect(stage.value?.model).toBeUndefined())
      expect(receive).not.toHaveBeenCalledWith({ action: 'release', displayId: 'original' })
      expect(report).not.toHaveBeenCalled()
    }
    else {
      await vi.waitFor(() => expect(report).toHaveBeenCalledOnce())
      expect(receive).toHaveBeenCalledWith({ action: outcome === 'still preparing' ? 'reject' : 'release', displayId: 'original' })
    }
    expect(receive.mock.calls.some(([request]) => request.displayId === 'unrelated')).toBe(false)
    expect(stage.value?.model).toBeUndefined()
    expect(recall).not.toHaveBeenCalled()
    session.abort()
  })

  it.each(['visible', 'muted'])('reports the latest %s state after a slow hidden acknowledgement', async (state) => {
    const mounted = ref(false)
    const muted = ref(false)
    const hidden = Promise.withResolvers<void>()
    let phase = 'prepare'
    const receive = vi.fn(async ({ action }) => {
      if (action === 'activate')
        phase = 'active'
      if (action === 'hidden')
        await hidden.promise
      return {
        state: phase,
        displayId: 'cold-stage',
        revision: '9',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall: vi.fn(async () => {}),
      visible: () => true,
      mounted: () => mounted.value,
      muted: () => muted.value,
      report,
    }))
    const hiddenReport = { action: 'hidden', displayId: 'cold-stage' }
    const visibleReport = { action: 'visible', displayId: 'cold-stage' }
    try {
      await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(hiddenReport))
      mounted.value = true
      muted.value = state === 'muted'
      await Promise.resolve()
      expect(receive).not.toHaveBeenCalledWith(visibleReport)
      expect(receive).not.toHaveBeenCalledWith({ action: 'muted', displayId: 'cold-stage' })
      hidden.resolve()
      await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ action: state, displayId: 'cold-stage' }))
      if (muted.value)
        expect(receive).not.toHaveBeenCalledWith(visibleReport)
      expect(report).not.toHaveBeenCalled()
    }
    finally {
      session.abort()
      hidden.resolve()
    }
  })

  it.each([
    ['muted', 'slow receipt'],
    ['hidden', 'slow receipt'],
    ['muted', 'failed report'],
    ['hidden', 'late poll'],
  ])('discards the old voice after a quick %s transition with a %s', async (pause, delay) => {
    const visible = ref(true)
    const muted = ref(false)
    const gate = Promise.withResolvers<void>()
    const reports: string[] = []
    let active = false
    let enabled = false
    let ticket = ''
    const receive = vi.fn(async ({ action }) => {
      if (action === 'activate')
        active = true
      if (action === 'visible') {
        reports.push(action)
        enabled = true
      }
      if (action === pause) {
        reports.push(action)
        if (delay === 'failed report' && reports.length === 2)
          throw new Error('No receipt.')
        if (delay !== 'late poll')
          await gate.promise
        enabled = false
        ticket = ''
      }
      const response = {
        state: active ? 'active' : 'prepare',
        displayId: 'display-west',
        revision: '3',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
        canPlay: enabled,
        autoplay: true,
        voiceId: enabled ? ticket : '',
        voiceTurnRef: ticket,
      }
      if (action === 'poll' && ticket === 'old' && delay === 'late poll')
        await gate.promise
      return response
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    vi.useFakeTimers()
    try {
      const stage = effects.run(() => useNimiPartnerStage({
        hideRevision: () => 0,
        recall: async () => {},
        visible: () => visible.value,
        mounted: () => true,
        muted: () => muted.value,
        report,
      }))!
      await vi.advanceTimersByTimeAsync(0)
      expect(reports).toEqual(['visible'])
      ticket = 'old'
      if (delay === 'late poll')
        await vi.advanceTimersByTimeAsync(500)
      muted.value = pause === 'muted'
      visible.value = pause !== 'hidden'
      muted.value = false
      visible.value = true
      await vi.advanceTimersByTimeAsync(500)
      expect(stage.value?.voice).toBeUndefined()
      if (delay !== 'late poll')
        expect(reports.at(-1)).toBe(pause)
      gate.resolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(stage.value?.voice).toBeUndefined()
      expect(reports).toEqual(delay === 'failed report' ? ['visible', pause, pause, 'visible'] : ['visible', pause, 'visible'])
      expect(report).toHaveBeenCalledTimes(delay === 'failed report' ? 1 : 0)
      ticket = 'new'
      await vi.advanceTimersByTimeAsync(500)
      const voice = stage.value!.voice!
      expect(await voice.read()).toEqual(Uint8Array.of(1))
      expect(await voice.current()).toBe(true)
      muted.value = true
      expect(voice.signal.aborted).toBe(true)
    }
    finally {
      session.abort()
      gate.resolve()
      vi.useRealTimers()
    }
  })

  it.each(['replaced', 'released', 'closed'])('ignores a late mute receipt once the display is %s', async (end) => {
    const muted = ref(false)
    const gate = Promise.withResolvers<void>()
    let requested = 'west'
    let active = ''
    const receive = vi.fn(async ({ action, displayId }) => {
      if (action === 'release' || !requested)
        return { state: 'released', displayId }
      if (action === 'activate')
        active = displayId
      if (action === 'muted') {
        await gate.promise
        return { state: 'active', displayId }
      }
      return {
        state: active === requested ? 'active' : 'prepare',
        displayId: requested,
        revision: '3',
        agentHandle: `handle-${requested}`,
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: Uint8Array.of(1),
        total: 1,
        autoplay: true,
        canPlay: true,
        voiceId: action === 'poll' && active === 'east' ? 'new' : '',
      }
    })
    const session = connect(vi.fn(), vi.fn(), false, receive)
    const report = vi.fn()
    vi.useFakeTimers()
    try {
      const stage = effects.run(() => useNimiPartnerStage({
        hideRevision: () => 0,
        recall: async () => {},
        visible: () => true,
        mounted: () => true,
        muted: () => muted.value,
        report,
      }))!
      await vi.advanceTimersByTimeAsync(0)
      muted.value = true
      muted.value = false
      expect(receive).toHaveBeenCalledWith({ action: 'muted', displayId: 'west' })
      if (end === 'closed')
        session.abort()
      requested = end === 'replaced' ? 'east' : ''
      await vi.advanceTimersByTimeAsync(1000)
      const voice = stage.value?.voice
      if (end === 'replaced')
        expect(voice).toBeDefined()
      else
        expect(stage.value?.model).toBeUndefined()
      receive.mockClear()
      gate.resolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(receive).not.toHaveBeenCalled()
      expect(report).not.toHaveBeenCalled()
      expect(stage.value?.voice).toBe(voice)
      expect(voice?.signal.aborted).not.toBe(true)
    }
    finally {
      session.abort()
      gate.resolve()
      vi.useRealTimers()
    }
  })

  it('receives the named partner and discards voice when the stage hides', async () => {
    const body = Uint8Array.of(8, 3, 9)
    const visible = ref(true)
    const recall = vi.fn(async () => {})
    const report = vi.fn()
    const manualRead = vi.fn()
    let phase = 'prepare'
    const receive = vi.fn(async ({ action, displayId, material }) => {
      if (action === 'activate')
        phase = 'active'
      if (action === 'read')
        expect(material).toBe('body')
      if (action !== 'poll')
        expect(displayId).toBe('display-west')
      return {
        state: phase,
        displayId: 'display-west',
        revision: '3',
        agentHandle: 'handle-west',
        conversationAnchorId: 'conversation',
        format: 'vrm',
        data: body,
        total: body.length,
        canPlay: true,
        autoplay: true,
        voiceId: action === 'poll' && phase === 'active' ? 'speech' : '',
      }
    })
    const session = connect(vi.fn(), manualRead, false, receive)
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall,
      visible: () => visible.value,
      muted: () => false,
      mounted: () => true,
      report,
    }))!
    await vi.waitFor(() => expect(stage.value?.model?.id).toBe('nimi-display-west-3'))
    expect(stage.value?.partner?.displayName).toBe('west')
    expect(manualRead).not.toHaveBeenCalled()
    expect(recall).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(stage.value?.voice).toBeDefined(), { timeout: 2000 })
    const speech = stage.value!.voice!
    visible.value = false
    expect(speech.signal.aborted).toBe(true)
    expect(stage.value?.voice).toBeUndefined()
    expect(receive).toHaveBeenCalledWith({ action: 'hidden', displayId: 'display-west' })
    expect(report).not.toHaveBeenCalled()
    session.abort()
    expect(stage.value?.model).toBeUndefined()
  })

  it('changes the binding shared with the chat window in one delivery', async () => {
    let target = 'west'
    const receive = vi.fn(async ({ action, displayId }) => ({
      state: action === 'read' || (action === 'poll' && displayId !== target) ? 'prepare' : 'active',
      displayId: target,
      revision: '3',
      agentHandle: `handle-${target}`,
      conversationAnchorId: 'conversation',
      format: 'vrm',
      data: Uint8Array.of(2, 9),
      total: 2,
    }))
    connect(vi.fn(), vi.fn(), false, receive)
    const stage = effects.run(() => useNimiPartnerStage({
      hideRevision: () => 0,
      recall: vi.fn(async () => {}),
      visible: () => true,
      muted: () => true,
      mounted: () => true,
      report: vi.fn(),
    }))!
    await vi.waitFor(() => expect(stage.value?.partner?.agentHandle).toBe('handle-west'))
    expect(localStorage.getItem('airi/nimi/selected-partner')).toBe('binding-west')
    target = 'east'
    await vi.waitFor(() => expect(stage.value?.partner?.agentHandle).toBe('handle-east'), { timeout: 2000 })
    expect(localStorage.getItem('airi/nimi/selected-partner')).toBe('binding-east')
  })

  it('keeps the selected partner when the client cannot receive desktop displays', async () => {
    connect(vi.fn(), vi.fn(), false)
    const partners = useNimiPartnersStore()
    const desktop = {
      hideRevision: () => 0,
      recall: vi.fn(async () => {}),
      visible: () => true,
      mounted: () => true,
      muted: () => false,
      report: vi.fn(),
    }
    const stage = effects.run(() => useNimiPartnerStage(desktop))!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    expect(stage.value?.partner?.displayName).toBe('west')
    expect(desktop.recall).not.toHaveBeenCalled()
    expect(desktop.report).not.toHaveBeenCalled()
  })

  it('keeps chat available without loading restricted partner settings', async () => {
    const snapshot = vi.fn()
    connect(snapshot, vi.fn(), false)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    expect(stage.value?.partner?.displayName).toBe('west')
    expect(stage.value?.readAloud).toBeUndefined()
    expect(partners.canManage).toBe(false)
    expect(snapshot).not.toHaveBeenCalled()
  })

  it.each(['live2d', 'vrm'] as const)('loads the selected %s file and releases its URL on session invalidation', async (kind) => {
    const bytes = Uint8Array.of(3, 7, 11)
    const fileName = kind === 'live2d' ? 'model.zip' : 'model.vrm'
    const readAsset = vi.fn().mockResolvedValue({ role: 'avatar', contentFormat: kind, fileName: fileName.toUpperCase(), content: bytes, sha256: 'digest', mediaType: 'application/octet-stream' })
    const scope = connect(vi.fn().mockResolvedValue({ profile: { contentFormat: kind, avatarAssetRef: 'asset-west' } }), readAsset)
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
      profile: agentHandle === 'handle-west' ? { contentFormat: 'vrm', avatarAssetRef: 'west' } : null,
    })), readAsset)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-west'
    await vi.waitFor(() => expect(readAsset).toHaveBeenCalledOnce())
    partners.binding = 'binding-east'
    pending.resolve({ role: 'avatar', contentFormat: 'vrm', content: Uint8Array.of(1) })
    await vi.waitFor(() => expect(stage.value?.loading).toBe(false))
    expect(stage.value?.partner?.displayName).toBe('east')
    expect(stage.value?.model).toBeUndefined()
    partners.binding = ''
    expect(stage.value).toBeUndefined()
  })

  it('preserves user default display model settings when no partner is selected and after leaving partner mode', async () => {
    const stageModel = useSettingsStageModel()
    stageModel.stageModelSelected = 'preset-live2d-1'
    stageModel.setStageModelRenderer('live2d')

    const readAsset = vi.fn().mockResolvedValue({
      role: 'avatar',
      contentFormat: 'vrm',
      fileName: 'model.vrm',
      content: Uint8Array.of(1, 2, 3),
      sha256: 'digest',
      mediaType: 'model/gltf-binary',
    })
    connect(vi.fn().mockResolvedValue({ profile: { contentFormat: 'vrm', avatarAssetRef: 'asset-west' } }), readAsset)
    const partners = useNimiPartnersStore()
    const stage = effects.run(useNimiPartnerStage)!
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))

    // Without a selected partner, user default display settings remain untouched.
    expect(stage.value).toBeUndefined()
    expect(stageModel.stageModelSelected).toBe('preset-live2d-1')
    expect(stageModel.stageModelRenderer).toBe('live2d')

    // Entering and leaving partner mode leaves AIRI's saved display selection intact.
    partners.binding = 'binding-west'
    await vi.waitFor(() => expect(stage.value?.model?.renderer).toBe('vrm'))
    expect(stageModel.stageModelSelected).toBe('preset-live2d-1')
    expect(stageModel.stageModelRenderer).toBe('live2d')

    partners.binding = ''
    expect(stage.value).toBeUndefined()
    expect(stageModel.stageModelSelected).toBe('preset-live2d-1')
    expect(stageModel.stageModelRenderer).toBe('live2d')
  })
})
