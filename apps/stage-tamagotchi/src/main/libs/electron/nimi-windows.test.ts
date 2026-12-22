import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

import { EventEmitter } from 'node:events'

import { expect, it, vi } from 'vitest'

import { isTrustedNimiRenderer, resetNimiWindows, trustNimiWindow } from './nimi-windows'

vi.mock('./location', () => ({
  baseUrl: () => ({ url: 'file:///bundle/renderer/index.html' }),
  getRendererRoot: () => '/bundle/renderer',
}))

function createWindow(destroyed = false) {
  let isDestroyed = destroyed
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: {},
    isDestroyed: vi.fn(() => isDestroyed),
    reload: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  })
  return {
    contents,
    markDestroyed: () => { isDestroyed = true },
    window: { webContents: contents } as unknown as BrowserWindow,
    event: (senderFrame = contents.mainFrame) => ({ sender: contents, senderFrame }) as unknown as IpcMainInvokeEvent,
  }
}

it('limits Nimi access and invalidation to live AIRI main frames', () => {
  const stage = createWindow()
  const foreign = createWindow()
  trustNimiWindow(stage.window)
  expect(isTrustedNimiRenderer(stage.event())).toBe(true)
  expect(isTrustedNimiRenderer(foreign.event())).toBe(false)
  expect(isTrustedNimiRenderer(stage.event({}))).toBe(false)
  for (const target of ['https://example.test', 'file:///bundle/renderer/other.html']) {
    const preventDefault = vi.fn()
    stage.contents.emit('will-navigate', { preventDefault }, target)
    expect(preventDefault).toHaveBeenCalledOnce()
  }
  const preventDefault = vi.fn()
  stage.contents.emit('will-navigate', { preventDefault }, 'file:///bundle/renderer/index.html?stage-runtime=minimal&synced-leader=false#/chat')
  expect(preventDefault).not.toHaveBeenCalled()
  resetNimiWindows()
  expect(stage.contents.reload).toHaveBeenCalledOnce()
  expect(foreign.contents.reload).not.toHaveBeenCalled()
  stage.contents.emit('destroyed')
  expect(isTrustedNimiRenderer(stage.event())).toBe(false)
})

it('reloads every live trusted window unconditionally regardless of retryable cause and skips destroyed windows', () => {
  const stage = createWindow()
  const chat = createWindow()
  const closed = createWindow()
  trustNimiWindow(stage.window)
  trustNimiWindow(chat.window)
  trustNimiWindow(closed.window)
  closed.markDestroyed()

  const onSessionInvalidated: (cause: { retryable: boolean, reasonCode: string, message: string }) => void = resetNimiWindows

  onSessionInvalidated({ retryable: true, reasonCode: 'TRANSIENT_DISCONNECT', message: 'retryable outage' })
  expect(stage.contents.reload).toHaveBeenCalledTimes(1)
  expect(chat.contents.reload).toHaveBeenCalledTimes(1)
  expect(closed.contents.reload).not.toHaveBeenCalled()
  expect(isTrustedNimiRenderer(closed.event())).toBe(false)

  onSessionInvalidated({ retryable: false, reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED', message: 'revoked' })
  expect(stage.contents.reload).toHaveBeenCalledTimes(2)
  expect(chat.contents.reload).toHaveBeenCalledTimes(2)

  stage.contents.emit('destroyed')
  chat.contents.emit('destroyed')
})
