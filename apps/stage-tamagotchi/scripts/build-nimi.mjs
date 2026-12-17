import process from 'node:process'

import { execFileSync } from 'node:child_process'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const target = process.argv[2]
const dev = target === 'dev'
const windows = target === 'windows-x86_64'
if (!dev && !windows && target !== 'macos-aarch64' && target !== 'serve')
  throw new Error('Select serve, dev, macos-aarch64 or windows-x86_64.')
if (!dev && target !== 'serve' && (process.platform !== (windows ? 'win32' : 'darwin') || process.arch !== (windows ? 'x64' : 'arm64')))
  throw new Error('Build the native AIRI package on its matching host.')

const require = createRequire(import.meta.url)
function run(name, args, env = process.env) {
  const manifest = require.resolve(`${name}/package.json`)
  const cli = resolve(dirname(manifest), require(manifest).bin[name])
  execFileSync(process.execPath, [cli, ...args], { cwd: project, env, stdio: 'inherit' })
}

if (target === 'serve') {
  run('vite', ['preview', '--config', 'vite.nimi-preview.config.mjs', '--host', '127.0.0.1', '--port', '1488', '--strictPort'])
  process.exit(0)
}

run('electron-vite', ['build'], { ...process.env, AIRI_NIMI_DEV: dev ? '1' : '0' })
await access(resolve(project, 'out/launcher/index.mjs'))
await access(resolve(project, 'out/bundle/renderer/index.html'))
if (dev) {
  // Home selects this exact development entry. Keep Ergosphere's bundle beside its real launcher.
  const directory = resolve(project, '../../dist-electron')
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'main.js'), 'await import(\'../apps/stage-tamagotchi/out/launcher/index.mjs\')\n')
}
else {
  const args = [windows ? '--win' : '--mac', windows ? '--x64' : '--arm64', '--dir', '--publish', 'never']
  const managedMac = !windows && process.env.GITHUB_ACTIONS === 'true' && process.env.NIMI_APP_PRODUCTION === 'true'
  const localMac = !windows && process.env.AIRI_LOCAL_MAC_SIGNING === '1'
  if (managedMac || localMac)
    args.push('-c.mac.timestamp=none', '-c.mac.notarize=false')
  // App Tools verifies the final bundle even when the builder has no signing certificate.
  if (managedMac || (localMac && process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false'))
    args.push('-c.mac.identity=-', '-c.mac.hardenedRuntime=false')
  if (localMac && !managedMac) {
    const electron = require.resolve('electron/package.json')
    const dist = resolve(dirname(electron), 'dist')
    const installedVersion = (await readFile(resolve(dist, 'version'), 'utf8')).trim().replace(/^v/, '')
    if (installedVersion !== require(electron).version)
      throw new Error('The installed Electron distribution must match the locked Electron package.')
    args.push(`-c.electronDist=${dist}`)
  }
  run('electron-builder', args)
  if (process.env.GITHUB_ACTIONS === 'true')
    execFileSync('git', ['status', '--porcelain'], { cwd: project, stdio: 'inherit' })
}
