<script setup lang="ts">
import { nimiCanChooseModel, nimiChatModelReady, nimiShell } from '@proj-airi/stage-ui/libs/nimi-session'
import { Badge, DockButton } from '@proj-airi/ui'
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{ iconClass: string }>()

const { t } = useI18n()
const mark = useTemplateRef<HTMLImageElement>('mark')
const needsChatModel = computed(() => nimiCanChooseModel.value && !nimiChatModelReady.value)
const label = computed(() => needsChatModel.value
  ? t('stage.nimi.centerNeedsChat')
  : t('stage.nimi.center'))

// The dock can fade or fold while idle. Only removing the replacement restores the shell handle.
watch([nimiShell, mark], ([shell, icon], _, cleanup) => {
  if (!shell || !icon)
    return
  shell.setAttribute('hide-handle', '')
  cleanup(() => shell.removeAttribute('hide-handle'))
}, { flush: 'post' })
</script>

<template>
  <DockButton
    v-if="nimiShell"
    data-testid="nimi-center-button"
    data-takes-pointer
    aria-haspopup="dialog"
    :label="label"
    :class="['relative']"
    @click="nimiShell.openCenter()"
  >
    <img ref="mark" src="../assets/nimi-logo.png" alt="" draggable="false" :class="['pointer-events-none', iconClass]">
    <Badge
      v-if="needsChatModel"
      :count="1"
      :class="[
        'pointer-events-none absolute right-0 top-0',
        'h-3.5! min-w-3.5! px-0.5! text-[10px]!',
        'bg-amber-400! text-amber-950! dark:bg-amber-400!',
      ]"
    />
  </DockButton>
</template>
