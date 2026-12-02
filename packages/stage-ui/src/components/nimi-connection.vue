<script setup lang="ts">
import type { NimiAIConfigSnapshot, NimiPortableAppAIConfigIntent } from '@nimiplatform/kit/core/sdk-contract'

import type { AiriCapability } from '../libs/nimi-session'

import { errorMessageFrom } from '@moeru/std'
import { createNimiCloudAIConfigCapabilityIntent, createNimiExternalAIConfigCapabilityIntent, createNimiLocalAIConfigCapabilityIntent } from '@nimiplatform/kit/core/sdk-contract'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NimiVoicePicker from './nimi-voice-picker.vue'

import { nimiCapabilities, nimiSession, nimiSnapshot } from '../libs/nimi-session'

const { t } = useI18n()
const expanded = ref(false)
const capability = ref<AiriCapability>('text.generate')
const route = ref<'local' | 'cloud' | 'external'>('local')
const parent = ref('')
const choice = ref('')
const query = ref('')
const options = shallowRef<{ label: string, intent: NimiPortableAppAIConfigIntent }[]>([])
const parents = shallowRef<{ id: string, label: string }[]>([])
const truncated = ref(false)
const config = shallowRef<NimiAIConfigSnapshot>()
const error = ref('')
const writing = ref(false)
const revision = ref(0)
const scope = computed(() => nimiSnapshot.value?.runtime.status === 'connected' ? nimiSnapshot.value.runtime.scope : null)
const current = computed(() => config.value?.effectiveSelections.find(s => s.capabilityContract === capability.value))
const currentModel = computed(() => {
  const resource = current.value?.resource
  return resource?.oneofKind === 'local' ? resource.local.label : resource?.oneofKind === 'cloud' ? resource.cloud.target.label : resource?.external.target.displayName
})
const status = computed(() => {
  const snapshot = nimiSnapshot.value
  if (snapshot?.identity.status !== 'signed-in')
    return snapshot?.identity.status ?? 'checking'
  return snapshot.runtime.status
})

watch([scope, expanded, capability, revision], async ([active, open], _, onCleanup) => {
  let live = true
  onCleanup(() => {
    live = false
  })
  config.value = undefined
  if (!active || !open)
    return
  try {
    const result = await active.client.aiConfig.get()
    if (live && !active.signal.aborted)
      config.value = result
  }
  catch (cause) {
    if (live)
      error.value = errorMessageFrom(cause) ?? String(cause)
  }
})

watch([scope, expanded, capability, route], async ([active, open, cap, kind], _, onCleanup) => {
  let live = true
  onCleanup(() => {
    live = false
  })
  parent.value = ''
  parents.value = []
  query.value = ''
  if (!active || !open || kind === 'local')
    return
  try {
    const result = await active.client.aiConfig.listOptions({ kind: kind === 'cloud' ? 'cloud-connectors' : 'external-executors', capabilityContract: cap })
    if (!live || active.signal.aborted)
      return
    if (result.kind === 'cloud-connectors')
      parents.value = result.options.filter(x => x.state === 'ready').map(x => ({ id: x.connectorRef, label: x.label }))
    if (result.kind === 'external-executors')
      parents.value = result.options.filter(x => x.state === 'ready').map(x => ({ id: x.executorRef, label: x.displayName }))
  }
  catch (cause) {
    if (live)
      error.value = errorMessageFrom(cause) ?? String(cause)
  }
})

watch([scope, expanded, capability, route, parent, query, config], async ([active, open, cap, kind, id, search, snapshot], _, onCleanup) => {
  let live = true
  onCleanup(() => {
    live = false
  })
  options.value = []
  choice.value = ''
  truncated.value = false
  if (!active || !open || !snapshot || (kind !== 'local' && !id))
    return
  try {
    const args = { capabilityContract: cap, ...(search ? { search } : {}) }
    const request = kind === 'local'
      ? { ...args, kind: 'local-loadouts' as const }
      : kind === 'cloud'
        ? { ...args, kind: 'cloud-targets' as const, connectorRef: id }
        : { ...args, kind: 'external-targets' as const, executorRef: id }
    const result = await active.client.aiConfig.listOptions(request)
    if (!live || active.signal.aborted)
      return
    truncated.value = result.truncated
    const previous = snapshot.config?.capabilities.find(item => item.capabilityContract === cap)
    const intent = { capabilityContract: cap, requiredFeatures: previous?.requiredFeatures ?? [] }
    if (result.kind === 'local-loadouts')
      options.value = result.options.filter(x => x.state === 'ready').map(x => ({ label: x.label, intent: createNimiLocalAIConfigCapabilityIntent(intent) }))
    if (result.kind === 'cloud-targets')
      options.value = result.options.filter(x => x.state === 'ready').map(x => ({ label: x.label, intent: createNimiCloudAIConfigCapabilityIntent({ ...intent, connectorRef: x.connectorRef, implementation: x.implementation, providerModelTarget: x.providerModelTarget }) }))
    if (result.kind === 'external-targets')
      options.value = result.options.filter(x => x.state === 'ready').map(x => ({ label: x.displayName, intent: createNimiExternalAIConfigCapabilityIntent({ ...intent, executorRef: x.executorRef, targetRef: x.targetRef }) }))
  }
  catch (cause) {
    if (live)
      error.value = errorMessageFrom(cause) ?? String(cause)
  }
})

async function save() {
  const active = scope.value
  const snapshot = config.value
  const model = choice.value === '' ? undefined : options.value[Number(choice.value)]
  if (!active || !snapshot || !model || writing.value)
    return
  writing.value = true
  error.value = ''
  try {
    const intents = snapshot.config?.capabilities ?? []
    const defaults = intents.find(x => x.capabilityContract === capability.value)?.defaults
    const capabilities = [...intents.filter(x => x.capabilityContract !== capability.value), { ...model.intent, defaults }]
    const result = await active.client.aiConfig.overwrite({ expectedRevision: snapshot.revision, capabilities, ...(snapshot.record ? { record: { action: 'save', configRef: snapshot.record.configRef } } : {}) })
    active.signal.throwIfAborted()
    if (result.outcome === 'conflict')
      error.value = t('stage.nimi.conflict')
    revision.value++
  }
  catch (cause) {
    if (!active.signal.aborted)
      error.value = errorMessageFrom(cause) ?? String(cause)
  }
  finally { writing.value = false }
}

async function connect() {
  const session = nimiSession.value
  if (!session)
    return
  error.value = ''
  try {
    if (nimiSnapshot.value?.identity.status === 'signed-in')
      await session.connectRuntime()
    else if (session.account.kind === 'app-session')
      await session.account.signIn()
    else await session.account.openAccountOwner()
  }
  catch (cause) { error.value = errorMessageFrom(cause) ?? String(cause) }
}
</script>

<template>
  <aside v-if="nimiSession" class="fixed right-3 top-3 z-50 max-w-[calc(100vw-1.5rem)] rounded-xl bg-neutral-50 p-2 text-sm text-neutral-900 shadow-md dark:bg-neutral-900 dark:text-neutral-100">
    <button type="button" :aria-expanded="expanded" class="px-2 py-1" @click="expanded = !expanded">
      Nimi · {{ t(`stage.nimi.status.${status}`) }}
    </button>
    <button v-if="!scope && status !== 'checking'" type="button" class="px-2 py-1" :disabled="nimiSnapshot?.busy !== 'none' || status === 'connecting'" @click="connect">
      {{ t('stage.nimi.connect') }}
    </button>
    <div v-if="expanded" class="grid max-h-[70vh] max-w-80 gap-3 overflow-auto p-2">
      <p>{{ t('stage.nimi.scope') }}</p>
      <template v-if="scope">
        <label>{{ t('stage.nimi.task') }}
          <select v-model="capability"><option v-for="c in nimiCapabilities" :key="c" :value="c">{{ t(`stage.nimi.tasks.${c.replace('.', '-')}`) }}</option></select>
        </label>
        <p v-if="currentModel">
          {{ currentModel }} · {{ current?.state }}
        </p>
        <label>{{ t('stage.nimi.source') }}
          <select v-model="route"><option v-for="r in ['local', 'cloud', 'external']" :key="r" :value="r">{{ t(`stage.nimi.routes.${r}`) }}</option></select>
        </label>
        <label v-if="route !== 'local'">{{ t('stage.nimi.connection') }}
          <select v-model="parent"><option value="" disabled>—</option><option v-for="p in parents" :key="p.id" :value="p.id">{{ p.label }}</option></select>
        </label>
        <label>{{ t('stage.nimi.search') }} <input v-model="query" type="search"></label>
        <label>{{ t('stage.nimi.model') }}
          <select v-model="choice"><option value="" disabled>—</option><option v-for="(o, i) in options" :key="i" :value="String(i)">{{ o.label }}</option></select>
        </label>
        <NimiVoicePicker v-if="capability === 'audio.synthesize' && current?.state === 'ready'" :key="config?.revision" />
        <p v-if="truncated">
          {{ t('stage.nimi.narrow') }}
        </p>
        <button type="button" :disabled="choice === '' || writing" @click="save">
          {{ t('stage.nimi.save') }}
        </button>
        <button v-if="nimiSession.account.kind === 'app-session'" type="button" @click="nimiSession.disconnectRuntime()">
          {{ t('stage.nimi.disconnect') }}
        </button>
      </template>
      <button v-if="nimiSession.account.kind === 'app-session' && nimiSnapshot?.identity.status === 'signed-in'" type="button" @click="nimiSession.account.signOut()">
        {{ t('stage.nimi.signOut') }}
      </button>
    </div>
    <p v-if="error || nimiSnapshot?.issue" role="alert">
      {{ error || nimiSnapshot?.issue?.message }}
    </p>
  </aside>
</template>
