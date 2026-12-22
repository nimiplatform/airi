<script setup lang="ts">
import { errorMessageFrom } from '@moeru/std'
import { BasicButton, Button, FieldInput } from '@proj-airi/ui'
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { AIRI_AI_SLOTS, nimiCanChooseModel, nimiRevoked, nimiScope, nimiShell, nimiSnapshot, nimiSpeechModelReady, nimiSpeechSlot, requireNimiScope } from '../libs/nimi-session'
import { speakWithNimi } from '../libs/nimi-voice'

const props = defineProps<{ initialText?: string }>()
const { t } = useI18n()
const text = ref(props.initialText || t('stage.nimi.voicePreview.greeting'))
const recording = ref('')
const pending = ref(false)
const error = ref('')
const connected = computed(() => nimiSnapshot.value?.runtime)
let controller: AbortController | undefined

function clearPreview() {
  controller?.abort()
  controller = undefined
  pending.value = false
  error.value = ''
  if (recording.value)
    URL.revokeObjectURL(recording.value)
  recording.value = ''
}

async function generatePreview() {
  clearPreview()
  const current = new AbortController()
  controller = current
  pending.value = true
  try {
    const blob = await speakWithNimi(requireNimiScope(), text.value.trim(), current.signal)
    current.signal.throwIfAborted()
    recording.value = URL.createObjectURL(blob)
  }
  catch (cause) {
    if (!current.signal.aborted)
      error.value = errorMessageFrom(cause) || String(cause)
  }
  finally {
    if (controller === current)
      pending.value = false
  }
}

watch([
  () => nimiShell.value ? nimiScope.value : (connected.value?.status === 'connected' ? connected.value.scope : undefined),
  nimiRevoked,
  nimiSpeechModelReady,
  () => nimiSpeechSlot.value?.modelName,
  () => nimiSpeechSlot.value?.voiceId,
], clearPreview, { flush: 'sync' })
onUnmounted(clearPreview)
</script>

<template>
  <div class="flex flex-col gap-3">
    <span v-if="nimiSpeechSlot?.voiceName">{{ nimiSpeechSlot.voiceName }}</span>
    <BasicButton
      v-if="nimiCanChooseModel"
      size="unset"
      :class="['text-start underline']"
      @click="nimiShell?.openCenter({ section: 'models', slotId: AIRI_AI_SLOTS.speech })"
    >
      {{ t('stage.nimi.voicePreview.voice') }}
    </BasicButton>
    <FieldInput v-model="text" :label="t('stage.nimi.voicePreview.text')" />
    <Button
      v-if="pending"
      :label="t('stage.nimi.voicePreview.cancel')"
      @click="clearPreview"
    />
    <Button
      v-else
      icon="i-lucide:audio-lines"
      :label="t('stage.nimi.voicePreview.generate')"
      :disabled="!nimiSpeechModelReady || !text.trim()"
      @click="generatePreview"
    />
    <p v-if="error" role="alert">
      {{ error }}
    </p>
    <audio v-if="recording" :src="recording" :aria-label="t('stage.nimi.voicePreview.recording')" controls class="w-full" />
  </div>
</template>
