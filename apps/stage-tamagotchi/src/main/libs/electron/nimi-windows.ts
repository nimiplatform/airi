import type { BrowserWindow, WebContents } from 'electron'

import { baseUrl, getRendererRoot } from './location'

export const stageWindowQuery = { 'synced-leader': 'true', 'fullscreen-host': 'main-window' }
export const workspaceWindowQuery = { 'synced-leader': 'false', 'fullscreen-host': 'workspace-window' }
export const chatWindowQuery = { 'stage-runtime': 'minimal', 'synced-leader': 'false' }

export const settingsWindowQuery = { 'synced-leader': 'false' }

const trusted = new Set<WebContents>()

export function nimiRendererUrls() {
  const entry = baseUrl(getRendererRoot()).url
  return [stageWindowQuery, { ...stageWindowQuery, 'start-hidden': 'true' }, workspaceWindowQuery, chatWindowQuery, settingsWindowQuery].map((query) => {
    const url = new URL(entry)
    url.search = new URLSearchParams(query).toString()
    return url.href
  })
}

export function trustNimiWindow(window: BrowserWindow) {
  const contents = window.webContents
  trusted.add(contents)
  contents.once('destroyed', () => trusted.delete(contents))
  const allowNavigation = (event: Electron.Event, target: string) => {
    const url = new URL(target)
    url.hash = ''
    if (!nimiRendererUrls().includes(url.href))
      event.preventDefault()
  }
  contents.on('will-navigate', allowNavigation)
  contents.on('will-redirect', allowNavigation)
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

export function isTrustedNimiRenderer(event: Electron.IpcMainInvokeEvent) {
  return trusted.has(event.sender) && event.senderFrame === event.sender.mainFrame
}

/** Unconditionally reloads every live trusted AIRI window on session invalidation. */
export function resetNimiWindows() {
  for (const contents of trusted) {
    if (contents.isDestroyed?.()) {
      trusted.delete(contents)
      continue
    }
    contents.reload()
  }
}
