import process from 'node:process'

import { resolve } from 'node:path'

import { nimiWebViteConfig } from '@nimiplatform/app-tools/web'
import { defineConfig, loadEnv, mergeConfig } from 'vite'

import { createStageWebConfig } from './vite.config'

const repoRoot = resolve(import.meta.dirname, '../..')

export default defineConfig(({ command, mode }) => {
  const env = { ...loadEnv(mode, repoRoot, ''), ...process.env }
  if (env.NIMI_WEB_ARCHIVE)
    env.NIMI_WEB_ARCHIVE = resolve(repoRoot, env.NIMI_WEB_ARCHIVE)

  const nimi = nimiWebViteConfig({
    credentialMode: 'same-origin-cookie',
    root: repoRoot,
    env,
    serve: command === 'serve',
    release: mode === 'web-release',
  })

  const stage = createStageWebConfig({ assetsDir: nimi.build?.assetsDir })
  return mergeConfig(mergeConfig(stage, {
    root: import.meta.dirname,
    envDir: repoRoot,
    cacheDir: 'node_modules/.vite-nimi-web',
    optimizeDeps: { entries: ['src/main.web.ts'] },
    build: { outDir: resolve(repoRoot, '.nimi/local/web-dist'), emptyOutDir: true },
    plugins: [{
      name: 'airi-nimi-web-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html: string) => html.replace('src="/src/main.ts"', 'src="/src/main.web.ts"'),
      },
    }],
  }), nimi)
})
