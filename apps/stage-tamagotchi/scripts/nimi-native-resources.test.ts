import process from 'node:process'

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, onTestFinished } from 'vitest'

import { macProtectedLocalResource, verifyProtectedLocalResources } from './nimi-native-resources'

function temporaryResources() {
  const root = mkdtempSync(join(tmpdir(), 'airi-native-resources-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

it.runIf(process.platform === 'darwin' && process.arch === 'arm64')('packages the Kit-owned macOS binding at its installed location', () => {
  const resources = temporaryResources()
  const spec = macProtectedLocalResource(createRequire(import.meta.url))
  const unpacked = join(resources, 'app.asar.unpacked/node_modules/@nimiplatform/kit-protected-local-darwin-arm64')
  cpSync(spec.from, unpacked, { recursive: true })
  expect(() => verifyProtectedLocalResources(resources, 'darwin')).toThrow(/nimi-native/)
  cpSync(spec.from, join(resources, spec.to), { recursive: true })
  verifyProtectedLocalResources(resources, 'darwin')
  expect(readFileSync(join(resources, spec.to, 'LICENSE'))).toEqual(readFileSync(join(spec.from, 'LICENSE')))
})

it('requires the Windows binding in its unpacked node_modules package', () => {
  const resources = temporaryResources()
  const actual = join(resources, 'app.asar.unpacked/node_modules/@nimiplatform/kit-protected-local-win32-x64')
  mkdirSync(actual, { recursive: true })
  for (const name of ['index.cjs', 'package.json', 'LICENSE'])
    writeFileSync(join(actual, name), name)
  expect(() => verifyProtectedLocalResources(resources, 'win32')).toThrow(/nimi_shell_protected_local\.node/)
  writeFileSync(join(actual, 'nimi_shell_protected_local.node'), 'layout fixture')
  verifyProtectedLocalResources(resources, 'win32')
})
