import { contextBridge, ipcRenderer } from 'electron'

export function expose() {
  ipcRenderer.setMaxListeners(0)
  // Electron passes the operating system through a sandboxed preload argument.
  // eslint-disable-next-line node/prefer-global/process
  contextBridge.exposeInMainWorld('platform', process.platform)
  // AIRI's Eventa adapter uses just these two channels. Keep the native IPC event and process environment in the preload.
  contextBridge.exposeInMainWorld('electron', {
    ipcRenderer: {
      send(channel: string, payload: unknown) {
        if (channel !== 'eventa-message')
          throw new TypeError('Unknown AIRI message channel.')
        ipcRenderer.send(channel, payload)
      },
      on(channel: string, receive: (event: undefined, payload: unknown) => void) {
        if (channel !== 'eventa-message' && channel !== 'eventa-error')
          throw new TypeError('Unknown AIRI event channel.')
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => receive(undefined, payload)
        ipcRenderer.on(channel, listener)
        return () => {
          ipcRenderer.removeListener(channel, listener)
        }
      },
    },
  })
}
