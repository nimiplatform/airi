import process from 'node:process'

import { errorMessageFrom } from '@moeru/std'
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile'
import { app } from 'electron'

declare const __AIRI_NIMI_DEV__: boolean

try {
  configureNimiElectronAppHostProfile(app)
}
catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${errorMessageFrom(error) ?? String(error)}\n`)
  app.exit(78)
  throw error
}

async function startAiri() {
  const rendererArguments = process.argv.filter(value => value.startsWith('--nimi-dev-renderer-url'))
  if (__AIRI_NIMI_DEV__) {
    if (rendererArguments.length !== 1 || rendererArguments[0] !== '--nimi-dev-renderer-url=http://127.0.0.1:1488')
      throw new Error('AIRI requires its Desktop-supervised development renderer.')
    Object.assign(process.env, { ELECTRON_RENDERER_URL: 'http://127.0.0.1:1488' })
  }
  else {
    if (rendererArguments.length || process.env.ELECTRON_RENDERER_URL)
      throw new Error('Installed AIRI loads its packaged renderer.')
    if (process.platform === 'darwin') {
      const { ensureSelfResponsible } = await import('node-macos-disclaim')
      try {
        ensureSelfResponsible()
      }
      catch (error) {
        console.warn('macOS kept the launcher’s privacy permission attribution.', error)
      }
    }
  }

  const { startLauncher } = await import('@ergosphere-it/electron/launcher')
  const { default: config } = await import('virtual:ergosphere-it/config')
  // Nimi verifies installed packages. Only the Ergosphere bundle shipped in that package may run.
  await startLauncher({ ...config, disabled: true, launcherUrl: import.meta.url })
}

// Electron must wait for the application bundle to register its URL schemes before it emits ready.
// eslint-disable-next-line antfu/no-top-level-await
await startAiri()
