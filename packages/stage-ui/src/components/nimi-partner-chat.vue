<script setup lang="ts">
import { Alert, BasicButton, BasicTextarea, Button } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { nimiShell } from '../libs/nimi-session'
import { useNimiPartnerChatStore } from '../stores/nimi-partner-chat'
import { useNimiPartnersStore } from '../stores/nimi-partners'

defineProps<{ hideHeading?: boolean }>()
const { t } = useI18n()
const partners = useNimiPartnersStore()
const { selected, session, state } = storeToRefs(partners)
const chat = useNimiPartnerChatStore()
const transcript = useTemplateRef<HTMLElement>('transcript')

const failure = computed(() => {
  const reason = state.value?.actionError || state.value?.error || state.value?.lastTurnFailure?.reasonCode
  return reason && /ai[-_]config[-_]not[-_]found/i.test(reason) ? t('stage.nimi.partnerNeedsModel') : reason
})

watch([transcript, () => state.value?.messages], ([element]) => {
  if (element)
    element.scrollTop = element.scrollHeight
}, { flush: 'post' })

function enter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) {
    event.preventDefault()
    return
  }
  if (!event.shiftKey) {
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
    <div ref="transcript" role="log" :class="['min-h-0 flex-1 overflow-y-auto', 'flex flex-col gap-3']">
      <div
        v-for="message in state?.messages" :key="message.id"
        :class="['max-w-[90%] shrink-0', message.role === 'user' ? 'self-end' : 'self-start']"
      >
        <p
          v-if="message.text.trim() || message.kind === 'image' || message.status === 'streaming' || message.status === 'pending'"
          :class="[
            'w-fit max-w-full whitespace-pre-wrap break-words',
            'rounded-xl px-3 py-2',
            message.role === 'user' ? 'bg-primary-200/60 dark:bg-primary-900/60' : 'bg-neutral-200/70 dark:bg-neutral-800',
          ]"
        >
          {{ message.text || (message.kind === 'image' ? t('stage.nimi.partnerMedia') : '…') }}
        </p>
        <p
          v-if="message.role === 'assistant' && message.kind === 'text' && (message.status === 'canceled' || message.status === 'error')"
          role="status"
          :class="['mt-1 px-1 text-xs', 'text-neutral-600 dark:text-neutral-300']"
        >
          {{ message.status === 'canceled' ? t('stage.nimi.partnerReplyStopped') : t('stage.nimi.partnerReplyIncomplete') }}
        </p>
      </div>
    </div>
    <Alert v-if="chat.unsaved" tone="warning" live="polite">
      {{ t('stage.nimi.draftUnsaved') }}
      <template #actions>
        <Button type="button" size="sm" color="amber" variant="primary" :loading="chat.restoring" @click="chat.retrySave()">
          {{ t('stage.startup.retry') }}
        </Button>
      </template>
    </Alert>
    <p v-else-if="chat.previousChat" role="alert" class="text-sm">
      {{ t('stage.nimi.previousChat') }}
    </p>
    <Alert v-else-if="chat.needsChoice" tone="warning" live="polite" actions-placement="bottom">
      {{ t('stage.nimi.deliveryUnknown') }}
      <template #actions>
        <Button type="button" size="sm" color="amber" variant="primary" :disabled="!chat.canRetry" :loading="chat.sending" @click="chat.retry()">
          {{ t('stage.nimi.retryOriginal') }}
        </Button>
        <Button type="button" size="sm" :disabled="!chat.canSendAsNew" @click="chat.sendAsNew()">
          {{ t('stage.nimi.sendAsNew') }}
        </Button>
      </template>
    </Alert>
    <p v-else-if="failure" role="alert" class="text-sm">
      {{ failure }}
    </p>
    <BasicButton v-if="partners.canManage" size="unset" :class="['self-start underline']" @click="partners.manageSelected">
      {{ t('stage.nimi.managePartner') }}
    </BasicButton>
    <div v-if="!session" role="status" class="text-sm">
      {{ t('stage.nimi.draftOffline') }}
      <BasicButton size="unset" class="underline" @click="nimiShell?.openCenter({ section: 'account' })">
        {{ t('stage.nimi.connect') }}
      </BasicButton>
    </div>
    <BasicButton v-else-if="state?.status === 'failed' || state?.status === 'stale'" @click="partners.refresh()">
      {{ t('stage.startup.retry') }}
    </BasicButton>
    <form class="flex items-end gap-2" @submit.prevent="chat.send">
      <BasicTextarea
        :key="chat.writer"
        :model-value="chat.draft"
        :aria-busy="chat.restoring"
        :readonly="chat.sending"
        :submit-on-enter="false"
        v-bind="chat.inputEvents"
        :aria-label="t('stage.nimi.partnerMessage')"
        :placeholder="t('stage.nimi.partnerMessage')"
        :class="[
          'min-w-0 flex-1 resize-none overflow-y-auto',
          'min-h-[1lh] max-h-[6lh]',
          // A draft can arrive while the window is hidden and BasicTextarea measures zero height.
          'field-sizing-content supports-[field-sizing:content]:h-auto!',
        ]"
        @keydown.enter="enter"
      />
      <BasicButton v-if="state?.activeTurnId" type="button" :aria-label="t('stage.chat.actions.stop')" @click="chat.interrupt()">
        <span class="i-solar:stop-outline size-5" />
      </BasicButton>
      <BasicButton v-else-if="chat.previousChat" type="button" size="sm" :disabled="!chat.canSendAsNew" @click="chat.sendAsNew()">
        {{ t('stage.nimi.sendAsNew') }}
      </BasicButton>
      <button v-else-if="!chat.needsChoice" type="submit" :disabled="!chat.canSend" :aria-label="t('stage.chat.actions.send')" :class="['size-10 rounded-full', 'bg-primary-500 text-white disabled:opacity-40']">
        <span class="i-mingcute:arrow-up-line inline-block size-5" />
      </button>
    </form>
  </section>
</template>
