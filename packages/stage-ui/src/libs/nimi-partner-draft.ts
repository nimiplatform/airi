import type { NimiAppScope } from '@nimiplatform/app-shell'
import type { AgentDraftSaveStatus, AgentPendingSubmission } from '@nimiplatform/kit/features/chat/headless'

import { createAgentComposerPersistence } from '@nimiplatform/kit/features/chat/headless'
import { shallowRef } from 'vue'

import { sha256Hex } from './file-transfer/transfer'

/**
 * App storage isolates the account and installation. Kit uses the partner binding.
 * A separate directory keeps a new conversation from loading the previous one's draft.
 */
export function openPartnerDraft(
  scope: NimiAppScope,
  agentBinding: string,
  anchor: string,
  initial: string,
  previous?: Promise<void>,
) {
  const directory = sha256Hex(new Blob([anchor]))
  const storage = scope.client.storage
  const editing = new AbortController()
  const draft = { current: initial, revision: 0 }
  const status = shallowRef<AgentDraftSaveStatus>('loading')
  let changed: (() => void) | undefined
  let pending: AgentPendingSubmission | null = null

  async function location(path: string) {
    const key = await directory
    scope.signal.throwIfAborted()
    return `airi/${key}/${path}`
  }

  const store = createAgentComposerPersistence({
    agentBinding,
    draft,
    storage: {
      async readJson(path) {
        await previous
        return storage.readJson(await location(path))
      },
      async writeJson(path, value) {
        return storage.writeJson(await location(path), value)
      },
    },
    isCurrent: () => !scope.signal.aborted,
    onState: state => status.value = state,
    onSubmission: request => pending = request,
    onRestored() {},
    subscribe(listener) {
      changed = listener
      return () => changed = undefined
    },
  })

  return {
    anchor,
    scope,
    signal: editing.signal,
    store,
    status,
    get text() { return draft.current },
    get pending() { return pending },
    edit(text: string) {
      draft.current = text
      draft.revision++
      changed?.()
    },
    // Finish a write with this editor's captured text after a partner switch.
    // Reading the live textarea here can put the next partner's text on disk.
    async close() {
      editing.abort()
      try {
        await store.ready
        await store.flush()
      }
      finally {
        store.close()
      }
    },
  }
}
