<script setup lang="ts">
import NimiConnection from '@proj-airi/stage-ui/components/nimi-connection.vue'

import { errorMessageFrom } from '@moeru/std'
import { readNimiChatSpace } from '@proj-airi/stage-ui/libs/nimi-chat-space'
import { nimiSnapshot } from '@proj-airi/stage-ui/libs/nimi-session'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const stageElement = useTemplateRef<HTMLDivElement>('stage')
const viewKey = computed(() => nimiSnapshot.value?.webView?.viewKey)

const scope = computed(() => nimiSnapshot.value?.webView?.scope)
const verified = shallowRef<{ view: string, space: string }>()
const error = ref('')
const attempt = ref(0)

// Kit keeps the admitted view across brief disconnects. Only a new admission needs to recover its space.
watch([viewKey, scope, attempt], async ([view, active], _, onCleanup) => {
  if (verified.value?.view !== view)
    verified.value = undefined
  error.value = ''
  if (!view || !active || verified.value)
    return

  let current = true
  onCleanup(() => {
    current = false
  })
  try {
    const space = await readNimiChatSpace(active)
    if (current && !active.signal.aborted)
      verified.value = { view, space }
  }
  catch (cause) {
    if (current && !active.signal.aborted)
      error.value = errorMessageFrom(cause) ?? t('stage.startup.failed')
  }
}, { immediate: true, flush: 'sync' })

watch([stageElement, verified, attempt], async ([element, owner], _, onCleanup) => {
  if (!element || !owner)
    return
  let current = true
  let stage: ReturnType<typeof import('./mount-stage-web').mountStageWeb> | undefined
  onCleanup(() => {
    current = false
    stage?.unmount()
  })
  try {
    const { mountStageWeb } = await import('./mount-stage-web')
    if (current)
      stage = mountStageWeb(element, owner.space)
  }
  catch (cause) {
    if (current)
      error.value = errorMessageFrom(cause) ?? t('stage.startup.failed')
  }
}, { flush: 'post' })
</script>

<template>
  <div :class="!verified && 'airi-access min-h-dvh flex flex-col items-center justify-center gap-4 px-6 text-center'">
    <template v-if="!verified">
      <img src="/maskable_icon_x192.png" class="rounded-2xl" width="80" height="80" alt="">
      <h1 class="text-3xl font-bold">
        AIRI
      </h1>
      <p>{{ t('stage.nimi.scope') }}</p>
    </template>
    <NimiConnection :entry="!verified" :panel-only="!!verified" />
    <a v-if="!verified" href="https://github.com/nimiplatform/airi/blob/nimi/NIMI_APP.md" class="text-sm underline" target="_blank" rel="noopener noreferrer">{{ t('stage.nimi.about') }}</a>
    <div v-if="error" role="alert" class="p-4">
      <p>{{ error }}</p>
      <button type="button" class="underline" @click="attempt++">
        {{ t('stage.startup.retry') }}
      </button>
    </div>
  </div>
  <div v-if="verified" ref="stage" class="h-full w-full" />
</template>

<style scoped>
@media (prefers-color-scheme: dark) {
  .airi-access {
    background: #14191b;
    color: #edf7f7;
  }
}
</style>
