<script setup lang="ts">
import { errorMessageFrom } from '@moeru/std'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { nimiSnapshot } from '../libs/nimi-session'
import { readNimiVoicePresets, saveNimiVoice } from '../libs/nimi-voice-preset'

const { t } = useI18n()
const scope = computed(() => nimiSnapshot.value?.runtime.status === 'connected' ? nimiSnapshot.value.runtime.scope : undefined)
const catalog = shallowRef<Awaited<ReturnType<typeof readNimiVoicePresets>>>()
const error = ref('')
const saving = ref(false)

watch(scope, async (active, _, onCleanup) => {
  let current = true
  onCleanup(() => {
    current = false
  })
  catalog.value = undefined
  error.value = ''
  if (!active)
    return
  try {
    const result = await readNimiVoicePresets(active)
    if (current)
      catalog.value = result
  }
  catch (cause) {
    if (current)
      error.value = errorMessageFrom(cause) || String(cause)
  }
}, { immediate: true })

async function select(event: Event) {
  const active = scope.value
  const list = catalog.value
  const input = event.currentTarget as HTMLSelectElement
  if (!active || !list)
    return
  saving.value = true
  error.value = ''
  try {
    const selected = input.value
    await saveNimiVoice(active, list.route, selected)
    if (scope.value === active)
      catalog.value = { ...list, selected }
  }
  catch (cause) {
    if (!active.signal.aborted) {
      input.value = list.selected
      error.value = errorMessageFrom(cause) || String(cause)
    }
  }
  finally { saving.value = false }
}
</script>

<template>
  <label v-if="catalog?.options.length">
    {{ t('stage.nimi.voicePreview.voice') }}
    <select :value="catalog.selected" :disabled="saving" @change="select">
      <option value="">{{ t('stage.nimi.voicePreview.modelVoice') }}</option>
      <option v-for="voice in catalog.options" :key="voice.voiceId" :value="voice.voiceId">{{ voice.name }}</option>
    </select>
  </label>
  <p v-if="error" role="alert">
    {{ error }}
  </p>
</template>
