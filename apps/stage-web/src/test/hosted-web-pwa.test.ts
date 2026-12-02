// @vitest-environment node
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { build, resolveConfig } from 'vite'
import { describe, expect, it } from 'vitest'

import { stageWebPwa } from '../../vite/pwa'

describe('stage web service worker', () => {
  it.each([
    ['production', true],
    ['managed-web', false],
    ['web-release', false],
  ] as const)('builds the correct offline assets in %s mode', async (mode, offline) => {
    const root = await mkdtemp(join(tmpdir(), 'airi-pwa-'))
    try {
      await writeFile(join(root, 'index.html'), '<title>AIRI</title>')
      await build({ root, mode, plugins: [stageWebPwa()], configFile: false, logLevel: 'silent' })
      const files = await readdir(join(root, 'dist'))
      expect(files.includes('sw.js')).toBe(offline)
      expect(files.includes('manifest.webmanifest')).toBe(offline)
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('disables PWA registration with the Nimi dev config', async () => {
    const config = await resolveConfig({
      configFile: false,
      define: { __NIMI_APP_WEB_CONFIG__: '{}' },
      plugins: [stageWebPwa()],
    }, 'serve')
    expect(config.plugins.find(plugin => plugin.name === 'vite-plugin-pwa')?.api.disabled).toBe(true)
  })
})
