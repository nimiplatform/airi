import { EventEmitter } from 'node:events'

import { app, BrowserWindow, powerMonitor } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  electronGetWindowControlsState,
  electronGetWindowLifecycleState,
  electronWindowCenterSystemControls,
  electronWindowControlsStateChanged,
  electronWindowLifecycleChanged,
  electronWindowMinimize,
  electronWindowToggleMaximize,
} from '../../../shared/eventa'
import { observeTrayMenu, restoreStageOnActivation } from '../../windows/main/activation'
import { createPowerMonitorService } from './powerMonitor'
import { createWindowService } from './window'

const mocks = vi.hoisted(() => ({
  handlers: new Map<unknown, (payload: unknown, options: unknown) => unknown>(),
  platform: { isMacOS: false },
}))

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isActive: vi.fn(() => true) }),
  BrowserWindow: { getAllWindows: vi.fn() },
  powerMonitor: Object.assign(new EventEmitter(), { getSystemIdleState: () => 'active' }),
}))

// NOTICE:
// The handlers read the sender of the Electron IPC event, and a plain eventa context carries no such event.
// The double keeps each handler, so the test can call it as a chosen sender.
// Removal condition: eventa can supply raw IPC options to a handler in a test.
vi.mock('@moeru/eventa', async (importOriginal) => {
  return {
    ...await importOriginal<typeof import('@moeru/eventa')>(),
    defineInvokeHandler: (_context: unknown, event: unknown, handler: (payload: unknown, options: unknown) => unknown) => {
      mocks.handlers.set(event, handler)
    },
  }
})

vi.mock('@proj-airi/electron-vueuse/main', async importOriginal => ({
  ...await importOriginal<typeof import('@proj-airi/electron-vueuse/main')>(),
  createRendererLoop: () => ({ start: vi.fn(), stop: vi.fn() }),
  safeClose: vi.fn(),
}))

vi.mock('std-env', () => ({
  get isMacOS() { return mocks.platform.isMacOS },
  isWindows: false,
}))

vi.mock('../../libs/bootkit/lifecycle', () => ({
  onAppBeforeQuit: () => () => {},
  onAppWindowAllClosed: () => () => {},
}))

vi.mock('../../windows/shared/window', () => ({
  resizeWindowByDelta: vi.fn(),
  setWindowAlwaysOnTop: vi.fn(),
}))

const ownSender = { raw: { ipcMainEvent: { sender: { id: 7 } } } }
const otherSender = { raw: { ipcMainEvent: { sender: { id: 8 } } } }

class FakeWindow extends EventEmitter {
  readonly webContents = { id: 7, isDestroyed: () => false, isCrashed: () => false, isDevToolsFocused: () => false }
  isDestroyed = () => false
  isVisible = () => true
  isFocused = () => true
  isMinimized = () => false
  restore = vi.fn()
  showInactive = vi.fn()
  maximized = false
  fullscreen = false
  minimize = vi.fn()
  maximize = vi.fn()
  unmaximize = vi.fn()
  isFullScreen = () => this.fullscreen
  isMaximized = () => this.maximized
  isMinimizable = () => false
  isMaximizable = () => true
  isClosable = () => true
  buttonPosition: { x: number, y: number } | null = { x: 16, y: 15 }
  getWindowButtonPosition = () => this.buttonPosition
  setWindowButtonPosition = vi.fn((position: { x: number, y: number } | null) => {
    this.buttonPosition = position
  })
}

function setupService() {
  const window = new FakeWindow()
  const emit = vi.fn()
  const lifecycle = createWindowService({ context: { emit } as never, window: window as never })
  return { emit, window, lifecycle }
}

function invoke(event: unknown, sender: unknown = ownSender, payload?: unknown) {
  return mocks.handlers.get(event)!(payload, sender)
}

describe('window controls', () => {
  beforeEach(() => {
    mocks.handlers.clear()
    mocks.platform.isMacOS = false
  })

  it.each(['hide', 'minimize'])('returns the stage on foreground activation after %s with only the voice inlay visible', async (edge) => {
    mocks.platform.isMacOS = true
    const { window, lifecycle } = setupService()
    const inlay = new FakeWindow()
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([window, inlay] as never)
    restoreStageOnActivation(window as never, lifecycle, () => inlay as never)
    window.isVisible = () => false
    window.isMinimized = () => edge === 'minimize'
    window.emit(edge)
    app.emit('did-become-active', {} as never)
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(window.restore).toHaveBeenCalledTimes(edge === 'minimize' ? 1 : 0)
    expect(window.showInactive).toHaveBeenCalledOnce()
    window.emit('closed')
    expect(app.listenerCount('did-become-active')).toBe(0)
  })

  it.each(['other window', 'opening chat', 'tray', 'devtools', 'lost focus', 'another hide', 'lock', 'suspend', 'startup', 'shown', 'closed', 'other OS'])('leaves the stage alone on activation during %s', async (edge) => {
    mocks.platform.isMacOS = edge !== 'other OS'
    const { window, lifecycle } = setupService()
    const other = new FakeWindow()
    other.isVisible = () => edge === 'other window'
    const menu = new EventEmitter()
    if (edge === 'startup')
      window.isVisible = () => false
    vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([window, other] as never)
    restoreStageOnActivation(window as never, lifecycle, () => undefined)
    if (edge !== 'shown' && edge !== 'startup') {
      window.isVisible = () => false
      window.emit('hide')
    }
    if (edge === 'lock')
      lifecycle.setDevicePaused(true)
    app.emit('did-become-active', {} as never)
    if (edge === 'opening chat')
      other.isVisible = () => true
    if (edge === 'devtools')
      window.webContents.isDevToolsFocused = () => true
    if (edge === 'lost focus')
      vi.mocked(app.isActive).mockReturnValueOnce(false)
    if (edge === 'tray') {
      observeTrayMenu(menu as never)
      menu.emit('menu-will-show')
      menu.emit('menu-will-close')
    }
    if (edge === 'another hide') {
      window.emit('show')
      window.emit('hide')
    }
    if (edge === 'suspend')
      lifecycle.setDevicePaused(true)
    lifecycle.setDevicePaused(false)
    if (edge === 'closed')
      window.emit('closed')
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(window.showInactive).not.toHaveBeenCalled()
    window.emit('closed')
  })

  it.each(['suspend', 'lock-screen'])('keeps the stage paused after %s until both resume and unlock', (first) => {
    const { emit, window, lifecycle } = setupService()
    createPowerMonitorService({
      context: { emit } as never,
      window: window as never,
      setPaused: paused => lifecycle.setDevicePaused(paused),
    })
    try {
      const second = first === 'suspend' ? 'lock-screen' : 'suspend'
      const snapshot = () => invoke(electronGetWindowLifecycleState)
      powerMonitor.emit(first)
      expect(snapshot()).toMatchObject({ devicePaused: true })
      expect(lifecycle.recall(1)).toBe(false)
      powerMonitor.emit(second)
      powerMonitor.emit(first === 'suspend' ? 'resume' : 'unlock-screen')
      expect(snapshot()).toMatchObject({ devicePaused: true })
      expect(lifecycle.recall(1)).toBe(false)
      powerMonitor.emit(first === 'suspend' ? 'unlock-screen' : 'resume')
      expect(snapshot()).toMatchObject({ devicePaused: false })
      expect(lifecycle.recall(0)).toBe(false)
      expect(window.showInactive).not.toHaveBeenCalled()
      expect(lifecycle.recall(1)).toBe(true)
      expect(window.showInactive).toHaveBeenCalledOnce()
      const transitions = emit.mock.calls.filter(([event]) => event === electronWindowLifecycleChanged)
      expect(transitions.map(([, state]) => state.devicePaused)).toEqual([true, false])
    }
    finally {
      powerMonitor.removeAllListeners()
    }
  })

  it.each(['hide', 'minimize'])('rejects a recall sent before a native %s, then accepts a new one', (event) => {
    const { window, lifecycle } = setupService()
    window.isVisible = () => false
    window.isMinimized = () => event === 'minimize'
    window.emit(event)
    expect(lifecycle.recall(0)).toBe(false)
    expect(window.restore).not.toHaveBeenCalled()
    expect(window.showInactive).not.toHaveBeenCalled()
    window.emit('blur')
    expect(invoke(electronGetWindowLifecycleState)).toMatchObject({ hideRevision: 1 })
    expect(lifecycle.recall(1)).toBe(true)
    expect(window.restore).toHaveBeenCalledTimes(event === 'minimize' ? 1 : 0)
    expect(window.showInactive).toHaveBeenCalledOnce()
  })

  it('reports the buttons that the window allows', () => {
    setupService()

    expect(invoke(electronGetWindowControlsState)).toEqual({
      systemControls: false,
      fullscreen: false,
      maximized: false,
      minimizable: false,
      maximizable: true,
      closable: true,
    })
  })

  it('reports system controls on macOS', () => {
    mocks.platform.isMacOS = true
    setupService()

    expect(invoke(electronGetWindowControlsState)).toMatchObject({ systemControls: true })
  })

  it('centers the traffic lights on a taller title bar, and restores them', () => {
    mocks.platform.isMacOS = true
    const { window } = setupService()

    invoke(electronWindowCenterSystemControls, ownSender, { centerY: 26 })
    expect(window.buttonPosition).toEqual({ x: 16, y: 19 })

    invoke(electronWindowCenterSystemControls, ownSender, {})
    expect(window.buttonPosition).toEqual({ x: 16, y: 15 })
  })

  it('leaves the window buttons alone on other platforms and for another window', () => {
    const { window } = setupService()
    invoke(electronWindowCenterSystemControls, ownSender, { centerY: 26 })

    mocks.platform.isMacOS = true
    const mac = setupService()
    invoke(electronWindowCenterSystemControls, otherSender, { centerY: 26 })

    expect(window.setWindowButtonPosition).not.toHaveBeenCalled()
    expect(mac.window.setWindowButtonPosition).not.toHaveBeenCalled()
  })

  it('maximizes a normal window and restores a maximized window', () => {
    const { window } = setupService()

    invoke(electronWindowToggleMaximize)
    expect(window.maximize).toHaveBeenCalledTimes(1)
    expect(window.unmaximize).not.toHaveBeenCalled()

    window.maximized = true
    invoke(electronWindowToggleMaximize)
    expect(window.unmaximize).toHaveBeenCalledTimes(1)
    expect(window.maximize).toHaveBeenCalledTimes(1)
  })

  it('ignores requests from another window', () => {
    const { window } = setupService()

    invoke(electronWindowMinimize, otherSender)
    invoke(electronWindowToggleMaximize, otherSender)

    expect(window.minimize).not.toHaveBeenCalled()
    expect(window.maximize).not.toHaveBeenCalled()
    expect(invoke(electronGetWindowControlsState, otherSender)).toBeUndefined()
  })

  it.each([
    ['maximize', { maximized: true }],
    ['unmaximize', { maximized: false }],
    ['enter-full-screen', { fullscreen: true }],
    ['leave-full-screen', { fullscreen: false }],
  ])('sends the new state when the window fires %s', (eventName, expected) => {
    const { emit, window } = setupService()
    Object.assign(window, expected)

    window.emit(eventName)

    expect(emit).toHaveBeenCalledWith(electronWindowControlsStateChanged, expect.objectContaining(expected))
  })
})
