import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs'
import { contextBridge, ipcRenderer } from 'electron'

import { expose } from './shared'

expose()
installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer })
