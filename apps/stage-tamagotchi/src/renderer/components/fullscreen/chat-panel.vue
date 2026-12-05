<script setup lang="ts">
import type { ChatDraftHandover } from '../../../shared/eventa'

import NimiPartnerChat from '@proj-airi/stage-ui/components/nimi-partner-chat.vue'

import { ChatSessionsDrawer } from '@proj-airi/stage-ui/components'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useNimiPartnersStore } from '@proj-airi/stage-ui/stores/nimi-partners'
import { storeToRefs } from 'pinia'
import { shallowRef, useTemplateRef } from 'vue'

import ChatSpeechMuteButton from '../chat-window/chat-speech-mute-button.vue'
import ChatWindowStyleMenu from '../chat-window/chat-window-style-menu.vue'
import InteractiveArea from '../InteractiveArea.vue'

import { useChatDraftHandover } from '../../composables/use-chat-draft-handover'
import { useFullscreenCarry } from '../../composables/use-fullscreen-carry'

// The page of the chat surface: the legacy chat window, inside the fullscreen panel. The header takes the place of its
// title bar, because the panel is not a window to drag.
const partners = useNimiPartnersStore()
const { activeCard } = storeToRefs(useAiriCardStore())
const sessionsDrawerOpen = shallowRef(false)
const interactiveArea = useTemplateRef<InstanceType<typeof InteractiveArea>>('interactive-area')

// The panel stays mounted while the mode is open, so a chat mode switch can carry a draft to it more than once.
const handover = useChatDraftHandover(interactiveArea)

// The chat carries its unsent draft when the mode moves to another window.
useFullscreenCarry<ChatDraftHandover>('chat', {
  collect: handover.collect,
  restore: async (draft) => {
    await handover.restore(draft)
  },
})
</script>

<template>
  <div :class="['h-full w-full flex flex-col', 'bg-neutral-50 dark:bg-neutral-950']">
    <div :class="['flex items-center', 'gap-2', 'px-4 py-2']">
      <button
        v-if="!partners.partnerMode"
        type="button"
        :class="[
          'flex cursor-pointer select-none items-center gap-2 rounded-md px-1.5 py-0.5',
          'transition-all duration-200 ease-in-out',
          'hover:bg-neutral-200 dark:hover:bg-neutral-800',
        ]"
        @click="sessionsDrawerOpen = true"
      >
        <div :class="['i-solar:chat-line-bold', 'text-neutral-400 dark:text-neutral-500']" />
        <span :class="['whitespace-nowrap text-sm']">{{ activeCard?.name || 'AIRI' }}</span>
      </button>
      <div :class="['flex-1']" />
      <ChatSpeechMuteButton v-if="!partners.partnerMode" />
      <ChatWindowStyleMenu />
    </div>
    <NimiPartnerChat v-if="partners.partnerMode" class="min-h-0 flex-1" />
    <InteractiveArea
      v-else
      ref="interactive-area"
      :class="['min-h-0 w-full flex-1']"
    />
    <ChatSessionsDrawer v-if="!partners.partnerMode" v-model="sessionsDrawerOpen" />
  </div>
</template>
