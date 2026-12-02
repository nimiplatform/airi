import type { NimiAppScope } from '@nimiplatform/kit/core/app-session'
import type { InjectionKey } from 'vue'

import { createNimiAppRecordStore } from '@nimiplatform/kit/core/app-record-storage'
import { extractNimiErrorFields } from '@nimiplatform/kit/core/sdk-contract'
import { literal, object, parse, pipe, string, uuid } from 'valibot'

export const nimiChatSpaceKey: InjectionKey<string> = Symbol('nimi-chat-space')

const space = object({ id: literal('chat'), key: pipe(string(), uuid()) })

/** The protected record belongs to this AIRI installation and Nimi account. */
export async function readNimiChatSpace(scope: NimiAppScope) {
  scope.signal.throwIfAborted()
  const records = createNimiAppRecordStore(scope.client.storage.assets, 'airi/browser', value => parse(space, value))
  const saved = await records.read('chat')
  if (saved)
    return saved.key
  scope.signal.throwIfAborted()
  const candidate = { id: 'chat' as const, key: crypto.randomUUID() }
  try {
    await records.write(candidate, null)
    return candidate.key
  }
  catch (error) {
    // Another tab can create the account record between our read and create-only write.
    const detail = extractNimiErrorFields(error)
    if (detail.reasonCode !== 'APP_STORAGE_ENTRY_ALREADY_EXISTS' && detail.code !== 'already-exists')
      throw error
    scope.signal.throwIfAborted()
    const winner = await records.read('chat')
    if (winner)
      return winner.key
    throw error
  }
}
