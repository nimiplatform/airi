<script setup lang="ts">
import type { NimiAIConfigSnapshot, NimiPortableAppAIConfigIntent } from '@nimiplatform/kit/core/sdk-contract'

import type { AiriCapability } from '../libs/nimi-session'

import { errorMessageFrom } from '@moeru/std'
import { createNimiCloudAIConfigCapabilityIntent, createNimiExternalAIConfigCapabilityIntent, createNimiLocalAIConfigCapabilityIntent } from '@nimiplatform/kit/core/sdk-contract'
import { resolveModelConfigCurrentMachineLocalActionCopy, runModelConfigCurrentMachineLocalAction } from '@nimiplatform/kit/features/model-config/headless'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NimiVoicePicker from './nimi-voice-picker.vue'

import { nimiModelSettingsOpen as expanded, nimiCapabilities, nimiChatModelReady, nimiPartnerListRevision, nimiSession, nimiSnapshot } from '../libs/nimi-session'

defineProps<{ entry?: boolean, panelOnly?: boolean, compact?: boolean }>()
const { t, locale } = useI18n()
const localCopy = computed(() => resolveModelConfigCurrentMachineLocalActionCopy(locale.value))
const feedback = ref('')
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
const modelState = computed(() => {
  if (current.value?.state && current.value.state !== 'missing')
    return current.value.state
  const intent = config.value?.config?.capabilities.find(item => item.capabilityContract === capability.value)
  return intent?.route.oneofKind ? 'unavailable' : 'missing'
})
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

watch(expanded, (open) => {
  if (open)
    revision.value++
})

watch([scope, revision], async ([active], [previous], onCleanup) => {
  let live = true
  onCleanup(() => {
    live = false
  })
  if (active !== previous) {
    config.value = undefined
    nimiChatModelReady.value = false
    feedback.value = ''
    error.value = ''
  }
  if (!active)
    return
  try {
    const result = await active.client.aiConfig.get()
    if (live && !active.signal.aborted) {
      config.value = result
      nimiChatModelReady.value = result.effectiveSelections.some(item => item.capabilityContract === 'text.generate' && item.state === 'ready')
    }
  }
  catch (cause) {
    if (live)
      error.value = errorMessageFrom(cause) ?? String(cause)
  }
}, { immediate: true })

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

async function applyLocal() {
  const active = scope.value
  const snapshot = config.value
  if (!active || !snapshot || writing.value)
    return
  writing.value = true
  feedback.value = ''
  error.value = ''
  try {
    const manager = active.client.aiConfig
    const result = await runModelConfigCurrentMachineLocalAction({
      capabilityContracts: nimiCapabilities,
      capabilities: snapshot.config?.capabilities ?? [],
      revision: snapshot.revision,
      listOptions: query => manager.listOptions(query),
      onOverwrite: input => manager.overwrite(snapshot.record
        ? { ...input, record: { action: 'save', configRef: snapshot.record.configRef } }
        : input),
      isCurrent: () => !active.signal.aborted && config.value === snapshot,
    })
    if (active.signal.aborted)
      return
    if (result.outcome === 'conflict')
      error.value = t('stage.nimi.conflict')
    else if (result.outcome === 'no-selection')
      feedback.value = localCopy.value.noSelectionLabel
    else
      feedback.value = result.outcome === 'committed' ? localCopy.value.committedLabel : localCopy.value.appliedLabel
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
  <aside v-if="nimiSession && (!panelOnly || expanded)" data-takes-pointer :class="entry && '!static !bg-transparent !shadow-none'" class="fixed right-3 top-3 z-50 max-w-[calc(100vw-1.5rem)] rounded-xl bg-neutral-50 p-2 text-sm text-neutral-900 shadow-md dark:bg-neutral-900 dark:text-neutral-100">
    <button v-if="!entry && !panelOnly" type="button" :aria-expanded="expanded" :aria-label="`Nimi · ${t(`stage.nimi.status.${status}`)}`" :title="`Nimi · ${t(`stage.nimi.status.${status}`)}`" class="px-2 py-1" @click="expanded = !expanded">
      <span v-if="compact" aria-hidden="true" class="i-mingcute:link-line block size-5" />
      <span v-else>Nimi · {{ t(`stage.nimi.status.${status}`) }}</span>
    </button>
    <strong v-if="panelOnly" class="mr-4">Nimi · {{ t(`stage.nimi.status.${status}`) }}</strong>
    <button v-if="panelOnly" type="button" class="float-right p-1" :aria-label="t('stage.nimi.close')" @click="expanded = false">
      <span class="i-mingcute:close-line block size-5" />
    </button>
    <button v-if="(entry || expanded) && !scope && !nimiSnapshot?.pendingRevocation && !['checking', 'recovering', 'connecting'].includes(status)" type="button" class="rounded-lg bg-teal-700 px-4 py-2 text-white font-medium hover:bg-teal-800" :disabled="nimiSnapshot?.busy !== 'none' || status === 'connecting'" @click="connect">
      {{ t(nimiSnapshot?.identity.status === 'signed-in' ? 'stage.nimi.connect' : 'stage.nimi.signIn') }}
    </button>
    <p v-if="entry && ['checking', 'recovering', 'connecting'].includes(status)" role="status">
      {{ t(`stage.nimi.status.${status}`) }}
    </p>
    <button v-if="nimiSession.account.kind === 'app-session' && nimiSnapshot?.pendingRevocation" type="button" @click="nimiSession.account.signOut()">
      {{ t('stage.nimi.finishSignOut') }}
    </button>
    <div v-if="expanded && !entry" class="grid max-h-[70vh] max-w-80 gap-3 overflow-auto p-2">
      <p v-if="!scope">
        {{ t('stage.nimi.draftOffline') }}
      </p>
      <template v-if="scope">
        <button type="button" class="text-start underline" @click="nimiPartnerListRevision++">
          {{ t('stage.nimi.refreshPartners') }}
        </button>
        <h2 class="text-sm font-semibold">
          {{ t('stage.nimi.airiModels') }}
        </h2>
        <button type="button" class="rounded-lg bg-teal-700 px-3 py-2 text-white font-medium" :disabled="!config || writing" @click="applyLocal">
          {{ localCopy.title }} · {{ writing ? localCopy.savingLabel : localCopy.label }}
        </button>
        <p v-if="feedback" role="status">
          {{ feedback }}
        </p>
        <label>{{ t('stage.nimi.task') }}
          <select v-model="capability"><option v-for="c in nimiCapabilities" :key="c" :value="c">{{ t(`stage.nimi.tasks.${c.replace('.', '-')}`) }}</option></select>
        </label>
        <p v-if="config" role="status">
          {{ currentModel ? `${currentModel} · ` : '' }}{{ t(`stage.nimi.modelState.${modelState}`) }}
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
