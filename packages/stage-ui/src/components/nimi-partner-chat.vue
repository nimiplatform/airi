<script setup lang="ts">
import { errorMessageFrom } from '@moeru/std'
import { BasicButton, BasicTextarea } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { nimiSession, nimiSnapshot } from '../libs/nimi-session'
import { useNimiPartnerChatStore } from '../stores/nimi-partner-chat'
import { useNimiPartnersStore } from '../stores/nimi-partners'

defineProps<{ hideHeading?: boolean }>()
const { t } = useI18n()
const partners = useNimiPartnersStore()
const { scope, selected, state } = storeToRefs(partners)
const chat = useNimiPartnerChatStore()
const transcript = useTemplateRef<HTMLElement>('transcript')

const reconnectError = ref('')
watch(scope, () => {
  reconnectError.value = ''
})

async function reconnect() {
  reconnectError.value = ''
  try {
    await nimiSession.value?.connectRuntime()
  }
  catch (error) {
    reconnectError.value = errorMessageFrom(error) || String(error)
  }
}

const failure = computed(() => {
  const reason = state.value?.actionError || state.value?.error || state.value?.lastTurnFailure?.reasonCode
  return reason && /ai[-_]config[-_]not[-_]found/i.test(reason) ? t('stage.nimi.partnerNeedsModel') : reason
})

watch([transcript, () => state.value?.messages], ([element]) => {
  if (element)
    element.scrollTop = element.scrollHeight
}, { flush: 'post' })

function enter(event: KeyboardEvent) {
  if (!event.isComposing && !event.shiftKey) {
    event.preventDefault()
    void chat.send()
  }
}
</script>

<template>
  <section data-takes-pointer data-testid="nimi-partner-chat" :aria-label="selected?.displayName || t('stage.nimi.partners')" :class="['h-full min-h-0 w-full flex flex-col gap-2 rounded-xl p-3', 'bg-neutral-50/95 text-neutral-900 dark:bg-neutral-900/95 dark:text-neutral-100']">
    <header v-if="!hideHeading" class="shrink-0 font-semibold">
      {{ selected?.displayName || t('stage.nimi.partners') }}
    </header>
    <div ref="transcript" role="log" class="min-h-0 flex flex-1 flex-col gap-3 overflow-y-auto">
      <p v-for="message in state?.messages" :key="message.id" :class="['max-w-[90%] whitespace-pre-wrap break-words rounded-xl px-3 py-2', message.role === 'user' ? 'self-end bg-primary-200/60 dark:bg-primary-900/60' : 'self-start bg-neutral-200/70 dark:bg-neutral-800']">
        {{ message.text || (message.kind === 'image' ? t('stage.nimi.partnerMedia') : '…') }}
      </p>
    </div>
    <p v-if="failure" role="alert" class="text-sm">
      {{ failure }}
    </p>
    <div v-if="!scope" role="status" class="text-sm">
      {{ t('stage.nimi.draftOffline') }}
      <BasicButton
        v-if="nimiSnapshot?.runtime.status === 'disconnected'"
        size="unset" class="underline" @click="reconnect"
      >
        {{ t('stage.nimi.connect') }}
      </BasicButton>
      <p v-if="reconnectError" role="alert">
        {{ reconnectError }}
      </p>
    </div>
    <BasicButton v-else-if="state?.status === 'failed' || state?.status === 'stale'" @click="partners.refresh()">
      {{ t('stage.startup.retry') }}
    </BasicButton>
    <form class="flex items-end gap-2" @submit.prevent="chat.send">
      <BasicTextarea v-model="chat.draft" :aria-label="t('stage.nimi.partnerMessage')" :placeholder="t('stage.nimi.partnerMessage')" class="min-w-0 flex-1" @keydown.enter="enter" />
      <BasicButton v-if="state?.activeTurnId" type="button" :aria-label="t('stage.chat.actions.stop')" @click="chat.interrupt()">
        <span class="i-solar:stop-outline size-5" />
      </BasicButton>
      <button v-else type="submit" :disabled="!chat.canSend" :aria-label="t('stage.chat.actions.send')" :class="['size-10 rounded-full', 'bg-primary-500 text-white disabled:opacity-40']">
        <span class="i-mingcute:arrow-up-line inline-block size-5" />
      </button>
    </form>
  </section>
</template>
