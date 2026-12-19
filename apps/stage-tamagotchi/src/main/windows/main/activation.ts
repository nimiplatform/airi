import type { Menu } from 'electron'

import type { createWindowService } from '../../services/electron/window'

import { isRendererUnavailable, onWindowClosed } from '@proj-airi/electron-vueuse/main'
import { app, BrowserWindow } from 'electron'
import { isMacOS } from 'std-env'

import { onAppBeforeQuit } from '../../libs/bootkit/lifecycle'

let openTray: Menu | undefined

/** Native menus can activate the app before the selected command opens its window. */
export function observeTrayMenu(menu: Menu) {
  menu.on('menu-will-show', () => {
    openTray = menu
  })
  menu.on('menu-will-close', () => {
    setImmediate(() => {
      if (openTray === menu)
        openTray = undefined
    })
  })
}

/** macOS can activate the running process without a second launch or a Dock click. */
export function restoreStageOnActivation(stage: BrowserWindow, lifecycle: ReturnType<typeof createWindowService>, getInlay: () => BrowserWindow | undefined) {
  if (!isMacOS)
    return

  let pending: NodeJS.Immediate | undefined
  let shown = stage.isVisible()
  stage.once('show', () => {
    shown = true
  })

  function needsStage() {
    if (!shown || openTray || isRendererUnavailable(stage) || (stage.isVisible() && !stage.isMinimized()))
      return false
    // The voice inlay stays visible even when fully transparent.
    const inlay = getInlay()
    return !BrowserWindow.getAllWindows().some(window => !window.isDestroyed() && (
      (window !== stage && window !== inlay && window.isVisible())
      || (!window.webContents.isDestroyed() && window.webContents.isDevToolsFocused())
    ))
  }

  function activate() {
    clearImmediate(pending)
    const revision = lifecycle.recallRevision
    if (revision === undefined || !needsStage())
      return
    // Give the selected window or menu a turn to take focus. A later hide cancels the recall.
    pending = setImmediate(() => {
      if (app.isActive() && needsStage())
        lifecycle.recall(revision)
    })
  }

  function stop() {
    clearImmediate(pending)
    app.off('did-become-active', activate)
  }
  app.on('did-become-active', activate)
  const offBeforeQuit = onAppBeforeQuit(stop)
  onWindowClosed(stage, () => {
    offBeforeQuit()
    stop()
  })
}
