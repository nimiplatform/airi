import { lstatSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const macPackage = '@nimiplatform/kit-protected-local-darwin-arm64'
const windowsPackage = '@nimiplatform/kit-protected-local-win32-x64'
const macResource = 'nimi-native/protected-local'

export function macProtectedLocalResource(requireFromApp: NodeJS.Require) {
  const requireFromKit = createRequire(requireFromApp.resolve('@nimiplatform/kit/shell/electron/main'))
  return { from: realpathSync(dirname(requireFromKit.resolve(macPackage))), to: macResource }
}

export function verifyProtectedLocalResources(resources: string, platform: 'darwin' | 'win32') {
  const root = realpathSync(resources)
  const binding = platform === 'darwin'
    ? join(root, macResource)
    : join(root, 'app.asar.unpacked', 'node_modules', windowsPackage)
  for (const name of ['index.cjs', 'nimi_shell_protected_local.node', 'package.json', 'LICENSE']) {
    const entry = join(binding, name)
    const stat = lstatSync(entry, { throwIfNoEntry: false })
    if (!stat?.isFile() || !stat.size || (platform === 'darwin' && realpathSync(entry) !== entry))
      throw new Error(`AIRI's protected Nimi carrier requires a packaged, nonempty regular file at ${entry}`)
  }
}
