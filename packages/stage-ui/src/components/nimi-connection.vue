<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { nimiModelSettingsOpen as expanded, nimiPartnerListRevision, nimiSession, nimiSnapshot } from '../libs/nimi-session'

defineProps<{ entry?: boolean, panelOnly?: boolean, compact?: boolean }>()
const { t } = useI18n()

const connected = computed(() => nimiSnapshot.value?.runtime.status === 'connected')
const status = computed(() => {
  const snapshot = nimiSnapshot.value
  if (snapshot?.identity.status !== 'signed-in')
    return snapshot?.identity.status ?? 'checking'
  return snapshot.runtime.status
})
</script>

<template>
  <aside
    v-if="nimiSession && (!panelOnly || expanded)"
    data-takes-pointer
    :class="entry && '!static !bg-transparent !shadow-none'"
    class="fixed right-3 top-3 z-50 max-w-[calc(100vw-1.5rem)] rounded-xl bg-neutral-50 p-2 text-sm text-neutral-900 shadow-md dark:bg-neutral-900 dark:text-neutral-100"
  >
    <span v-if="!entry && !panelOnly" class="inline-flex items-center gap-1.5">
      <nimi-status-pill :variant="compact ? 'compact' : 'pill'" align="end" />
      <button
        type="button"
        :aria-expanded="expanded"
        :aria-label="`Nimi · ${t('stage.nimi.airiModels')}`"
        :title="`Nimi · ${t('stage.nimi.airiModels')}`"
        class="rounded-lg px-2 py-1 hover:bg-neutral-200/70 dark:hover:bg-neutral-800/70"
        @click="expanded = !expanded"
      >
        <span v-if="compact" aria-hidden="true" class="i-mingcute:link-line block size-5" />
        <span v-else>{{ t('stage.nimi.airiModels') }}</span>
      </button>
    </span>

    <header v-if="panelOnly" class="flex items-center justify-between gap-2 pb-1">
      <span class="flex items-center gap-2">
        <strong>Nimi · {{ t(`stage.nimi.status.${status}`) }}</strong>
        <nimi-status-pill variant="compact" align="end" />
      </span>
      <button type="button" class="p-1" :aria-label="t('stage.nimi.close')" @click="expanded = false">
        <span class="i-mingcute:close-line block size-5" />
      </button>
    </header>

    <div v-if="expanded && !entry" class="grid max-h-[70vh] max-w-80 gap-3 overflow-auto p-2">
      <p v-if="!connected">
        {{ t('stage.nimi.draftOffline') }}
      </p>
      <template v-else>
        <button type="button" class="text-start underline" @click="nimiPartnerListRevision++">
          {{ t('stage.nimi.refreshPartners') }}
        </button>
        <h2 class="text-sm font-semibold">
          {{ t('stage.nimi.airiModels') }}
        </h2>
        <div class="grid gap-2">
          <nimi-model-pill slot-id="main" />
          <nimi-model-pill slot-id="speech" />
          <nimi-model-pill slot-id="transcribe" />
        </div>
      </template>
    </div>

    <p v-if="nimiSnapshot?.issue" role="alert">
      {{ nimiSnapshot.issue.message }}
    </p>
  </aside>
</template>
