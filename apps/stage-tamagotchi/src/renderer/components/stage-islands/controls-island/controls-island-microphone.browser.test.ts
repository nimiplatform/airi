import type { NimiShellElement } from '@nimiplatform/app-shell'

import type { ControlsMenuAction, ControlsMenuRequest } from '../../../../shared/eventa'

import en from '@proj-airi/i18n/locales/en'

import { bindNimiShell } from '@proj-airi/stage-ui/libs/nimi-session'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { useSettingsAudioDevice } from '@proj-airi/stage-ui/stores/settings'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from 'vitest-browser-vue'
import { page } from 'vitest/browser'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import ControlsIsland from './index.vue'

import { controlsIslandPlacementKey } from './use-controls-island-placement'

import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'

const openMenu = vi.hoisted(() => vi.fn<(input: ControlsMenuRequest) => Promise<ControlsMenuAction | undefined>>())

vi.mock('@proj-airi/electron-vueuse', async () => {
  const { electronControlsMenuOpen } = await import('../../../../shared/eventa')
  return {
    useElectronEventaContext: () => ref({ on: vi.fn(() => vi.fn()), emit: vi.fn() }),
    useElectronEventaInvoke: (event: unknown) => event === electronControlsMenuOpen
      ? openMenu
      : vi.fn().mockResolvedValue(false),
    useElectronMouseInElement: () => ({ isOutside: ref(false) }),
  }
})

vi.mock('@moeru/eventa', async importOriginal => ({
  ...await importOriginal<typeof import('@moeru/eventa')>(),
  defineInvoke: () => vi.fn(),
}))

// The card store reads the account refs to synchronize cards. Without an account the user is `local`.
vi.mock('@proj-airi/stage-ui/stores/auth', async () => {
  const { ref } = await import('vue')
  const auth = {
    credits: ref(0),
    isAuthenticated: ref(false),
    needsLogin: ref(false),
    user: ref(null),
    userId: ref('local'),
    onAuthenticated: () => () => {},
    onLogout: () => () => {},
  }
  return { useAuthStore: () => auth }
})

/** `transitions` renders Vue transitions instead of stubs, so a test sees the elements that a user sees. */
function mountControlsIsland(options: { transitions?: boolean } = {}) {
  const pinia = createPinia()
  const dock = ref('bottom-right' as const)
  const screen = render(ControlsIsland, {
    global: {
      provide: {
        [controlsIslandPlacementKey as symbol]: {
          dock,
          isTop: computed(() => false),
          isLeft: computed(() => false),
          motionPhase: ref('idle'),
        },
      },
      plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en } })],
      directives: { 'track-button': {} },
      stubs: { transition: !options.transitions },
    },
  })
  const device = useSettingsAudioDevice(pinia)
  // The Island only asks the device store. The store owns the browser permission request, which a test cannot answer.
  const askPermission = vi.spyOn(device, 'askPermission')

  return { screen, device, askPermission, pinia }
}

beforeEach(async () => {
  openMenu.mockReset().mockResolvedValue('open-hearing')
  localStorage.clear()
  await page.viewport(1100, 850)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.style.lineHeight = ''
})

describe('controls Island Nimi Center', () => {
  it('sends only the partner name and leaves the partner for a valid local character', async ({ onTestFinished }) => {
    const reply = Promise.withResolvers<ControlsMenuAction>()
    const scope = {
      signal: new AbortController().signal,
      features: { localAgents: true, modelSettings: false },
      client: { agents: { listReferences: async () => ['West', 'East'].map(name => ({
        displayName: name,
        agentBinding: `binding-${name}`,
        agentHandle: `handle-${name}`,
        avatarUrl: null,
      })) } },
    }
    const shell = document.createElement('nimi-shell') as NimiShellElement
    Object.assign(shell, { session: {}, snapshot: { identity: { status: 'signed-in' }, runtime: { status: 'connected', scope }, revoked: false, view: { viewKey: 'connection-1', scope } } })
    onTestFinished(bindNimiShell(shell))
    const { screen, pinia } = mountControlsIsland()
    const partners = useNimiPartnersStore(pinia)
    const more = screen.getByTestId('controls-island-more')
    await vi.waitFor(() => expect(partners.state?.references).toHaveLength(2))
    partners.binding = 'binding-West'
    openMenu.mockReturnValueOnce(reply.promise)
    await more.click()
    expect(openMenu.mock.calls[0][0]).toEqual({
      anchor: expect.any(Object),
      align: 'end',
      side: 'left',
      signingIn: false,
      partnerName: 'West',
    })

    const cards = useAiriCardStore(pinia)
    cards.cards.set('default', cards.builtInCard)
    cards.activeCardId = 'default'
    partners.binding = 'binding-East'
    const action = { type: 'switch-character', characterId: 'default' } as const
    reply.resolve(action)
    await vi.waitFor(() => expect(more.element().getAttribute('aria-expanded')).toBe('false'))
    expect(partners.binding).toBe('binding-East')

    openMenu.mockResolvedValueOnce({ ...action, characterId: 'deleted' })
    await more.click()
    expect(openMenu.mock.calls[1][0].partnerName).toBe('East')
    expect(partners.binding).toBe('binding-East')

    openMenu.mockResolvedValueOnce(action)
    await more.click()
    await vi.waitFor(() => expect(partners.binding).toBe(''))
    expect(partners.partnerMode).toBe(false)
    expect(cards.activeCardId).toBe('default')

    partners.binding = 'binding-East'
    // A copy of the built-in card loads the Live2D archive before activation completes.
    const northId = await cards.addCard({ name: 'North', version: '1.0.0' }, 'scratch')
    openMenu.mockResolvedValueOnce({ ...action, characterId: northId })
    await more.click()
    await vi.waitFor(() => expect(partners.binding).toBe(''))
    expect(cards.activeCardId).toBe(northId)
    expect(partners.selected).toBeUndefined()

    openMenu.mockResolvedValueOnce(undefined)
    await more.click()
    expect(openMenu.mock.calls.at(-1)?.[0].partnerName).toBeNull()
  })

  it('moves the shell action to the dock and restores it when the stage is covered', async ({ onTestFinished }) => {
    const openCenter = vi.fn()
    const scope = { signal: new AbortController().signal, features: { modelSettings: true, localAgents: false, agentManagement: false } }
    const chat = { source: 'unset', posture: 'not-configured' }
    const shell = document.createElement('nimi-shell') as NimiShellElement
    Object.assign(shell, {
      session: {},
      snapshot: { identity: { status: 'signed-in' }, runtime: { status: 'connected', scope }, revoked: false, view: { viewKey: 'connection-1', scope } },
      getSlotState: (id: string) => id === 'main' ? { ...chat } : null,
      openCenter,
    })
    onTestFinished(bindNimiShell(shell))
    const { screen } = mountControlsIsland()
    const button = screen.getByTestId('nimi-center-button')

    await expect.element(button).toHaveAccessibleName('Open Nimi Center to choose a chat model')
    expect(shell.hasAttribute('hide-handle')).toBe(true)
    await button.click()
    expect(openCenter).toHaveBeenCalledExactlyOnceWith()
    Object.assign(chat, { source: 'cloud', posture: 'cloud-configured' })
    shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId: 'main' } }))
    await expect.element(button).toHaveAccessibleName('Open Nimi Center')

    await screen.rerender({ cursorAway: true })
    expect(shell.hasAttribute('hide-handle')).toBe(true)
    await screen.rerender({ stageCovered: true })
    expect(shell.hasAttribute('hide-handle')).toBe(false)
    await screen.rerender({ stageCovered: false, cursorAway: false })
    expect(shell.hasAttribute('hide-handle')).toBe(true)
    await screen.unmount()
    expect(shell.hasAttribute('hide-handle')).toBe(false)
  })
})

describe('controls Island microphone', () => {
  // The Island button must close the microphone for every feature, not only stop listening.
  it('starts listening after permission, then turns the microphone off without opening Hearing controls', async () => {
    const { screen, device, askPermission } = mountControlsIsland()
    askPermission.mockResolvedValue(true)
    const microphone = screen.getByTestId('controls-island-microphone')

    await expect.element(microphone).toHaveAccessibleName('Turn on microphone')
    await microphone.click()

    await expect.element(microphone).toHaveAttribute('aria-pressed', 'true')
    await expect.element(microphone).toHaveAccessibleName('Turn off microphone')
    expect(device.enabled).toBe(true)
    expect(device.off).toBe(false)
    expect(askPermission).toHaveBeenCalledOnce()
    expect(screen.getByTestId('hearing-config-dialog').query()).toBeNull()

    await microphone.click()

    await expect.element(microphone).toHaveAttribute('aria-pressed', 'false')
    expect(device.off).toBe(true)
    expect(device.enabled).toBe(true)
    expect(askPermission).toHaveBeenCalledOnce()
  })

  it('turns the microphone on again and listens without a second permission request', async () => {
    localStorage.setItem('settings/audio/input/enabled', 'true')
    localStorage.setItem('settings/audio/input/off', 'true')
    const { screen, device, askPermission } = mountControlsIsland()
    const microphone = screen.getByTestId('controls-island-microphone')
    await expect.element(microphone).toHaveAttribute('aria-pressed', 'false')

    await microphone.click()

    await expect.element(microphone).toHaveAttribute('aria-pressed', 'true')
    expect(device.off).toBe(false)
    expect(device.listening).toBe(true)
    expect(askPermission).not.toHaveBeenCalled()
  })

  it('ignores presses while the permission prompt is pending', async () => {
    const { screen, device, askPermission } = mountControlsIsland()
    const permission = Promise.withResolvers<boolean>()
    askPermission.mockReturnValue(permission.promise)
    const microphone = screen.getByTestId('controls-island-microphone')

    await microphone.click()
    await expect.element(microphone).toBeDisabled()
    ;(microphone.element() as HTMLButtonElement).click()

    expect(askPermission).toHaveBeenCalledOnce()
    expect(device.enabled).toBe(false)

    permission.resolve(true)

    await expect.element(microphone).toBeEnabled()
    await expect.element(microphone).toHaveAttribute('aria-pressed', 'true')
    expect(askPermission).toHaveBeenCalledOnce()
  })

  it('opens Hearing controls when the permission request fails', async () => {
    const { screen, device, askPermission } = mountControlsIsland()
    askPermission.mockResolvedValue(false)

    await screen.getByTestId('controls-island-microphone').click()

    await expect.element(screen.getByTestId('hearing-config-dialog')).toBeVisible()
    await expect.element(screen.getByTestId('hearing-microphone-switch')).toBeVisible()
    expect(device.enabled).toBe(false)
  })

  it('opens Hearing controls from the menu without asking for permission', async () => {
    const { screen, askPermission } = mountControlsIsland()

    await screen.getByTestId('controls-island-more').click()

    await expect.element(screen.getByTestId('hearing-config-dialog')).toBeVisible()
    expect(askPermission).not.toHaveBeenCalled()
  })

  it('keeps the microphone button in place when the microphone turns on', async () => {
    // The tooltip trigger lays out the button on a line, so the button's baseline decides its position.
    // A taller line makes a moved baseline visible as a moved button.
    document.documentElement.style.lineHeight = '2'
    const { screen, askPermission } = mountControlsIsland({ transitions: true })
    askPermission.mockResolvedValue(true)
    const microphone = screen.getByTestId('controls-island-microphone')
    await expect.element(microphone).toBeVisible()
    const before = microphone.element().getBoundingClientRect().top

    await microphone.click()

    await vi.waitFor(() => expect(microphone.element().querySelector('svg')).not.toBeNull())
    expect(microphone.element().getBoundingClientRect().top).toBe(before)
  })
})
