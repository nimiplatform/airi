import type { Readable } from 'node:stream'

import { createInterface } from 'node:readline'

const godotEnvironmentKeys = new Set([
  'PATH',
  'HOME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'USERPROFILE',
  'SYSTEMROOT',
  'WINDIR',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'DOTNET_ROOT',
  'DOTNET_ROOT_X64',
  'DOTNET_ROOT_ARM64',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_RUNTIME_DIR',
  'XDG_DATA_HOME',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'DBUS_SESSION_BUS_ADDRESS',
])

export function godotStageEnvironment(parent: NodeJS.ProcessEnv, packaged: boolean): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(parent).filter(([name]) => godotEnvironmentKeys.has(name.toUpperCase()))),
    AIRI_GODOT_STAGE_DEV_MODE: parent.AIRI_GODOT_STAGE_DEV_MODE ?? (packaged ? '0' : '1'),
  }
}

export function pipeProcessLog(stream: Readable, write: (message: string) => void) {
  const lines = createInterface({ input: stream.setEncoding('utf8'), crlfDelay: Infinity })
  lines.on('line', (line) => {
    const message = line.trim()
    if (message)
      write(message)
  })
}
