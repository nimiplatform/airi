<script setup lang="ts">
import { isNimiSession } from '@proj-airi/stage-ui/libs/nimi-session'

import HeaderFlux from './header-flux.vue'
import HeaderAvatar from './HeaderAvatar.vue'
import HeaderLink from './HeaderLink.vue'
</script>

<template>
  <header mb-1 w-full flex items-center justify-between gap-2>
    <HeaderLink />
    <slot />
    <div v-if="!isNimiSession()" flex items-center gap-2>
      <HeaderFlux />
      <HeaderAvatar />
    </div>
  </header>
</template>
