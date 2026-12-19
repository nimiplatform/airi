import type EventEmitter from 'node:events'

import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { BrowserWindow } from 'electron'

import { electronEvents } from '@proj-airi/electron-eventa'
import { onWindowClosed } from '@proj-airi/electron-vueuse/main'
import { powerMonitor } from 'electron'

import { onAppBeforeQuit } from '../../libs/bootkit/lifecycle'

export function createPowerMonitorService(params: {
  context: ReturnType<typeof createContext>['context']
  window: BrowserWindow
  setPaused: (paused: boolean) => void
}) {
  // The listeners live on the app-wide power monitor, so they go with the
  // window that owns them. A chat mode switch recreates a window, and each
  // copy would otherwise stay subscribed until the app quits.
  function onOff<EM extends EventEmitter, E extends string>(eventEmitter: EM, event: E, listener: Parameters<EM['on']>[1]) {
    const remove = () => {
      eventEmitter.off(event, listener)
    }
    eventEmitter.on(event, listener)
    const offBeforeQuit = onAppBeforeQuit(remove)
    onWindowClosed(params.window, () => {
      remove()
      offBeforeQuit()
    })
  }

  // A laptop can wake while its screen stays locked.
  let locked = powerMonitor.getSystemIdleState(1) === 'locked'
  let suspended = false
  params.setPaused(locked)
  onOff(powerMonitor, 'suspend', () => {
    suspended = true
    params.setPaused(true)
    params.context.emit(electronEvents.powerMonitor.suspended, undefined)
  })
  onOff(powerMonitor, 'resume', () => {
    suspended = false
    params.setPaused(locked)
    params.context.emit(electronEvents.powerMonitor.resumed, undefined)
  })
  onOff(powerMonitor, 'lock-screen', () => {
    locked = true
    params.setPaused(true)
    params.context.emit(electronEvents.powerMonitor.lockScreen, undefined)
  })
  onOff(powerMonitor, 'unlock-screen', () => {
    locked = false
    params.setPaused(suspended)
    params.context.emit(electronEvents.powerMonitor.unlockScreen, undefined)
  })
}
