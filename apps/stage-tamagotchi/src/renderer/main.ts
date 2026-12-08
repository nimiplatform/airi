import type { NimiShellBootstrap } from '@nimiplatform/app-shell/runtime'
import type { Plugin } from 'vue'
import type { RouteRecordRaw } from 'vue-router'

import Tres from '@tresjs/core'

import { autoAnimatePlugin } from '@formkit/auto-animate/vue'
import {
  ensureNimiShellMounted,
  getNimiShell,
  hasElectronRuntime,

} from '@nimiplatform/app-shell/runtime'
import { PiniaColada } from '@pinia/colada'
import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { settingsSearchModules } from '@proj-airi/stage-pages/settings-search'
import { backdropSurfaceHostKey } from '@proj-airi/stage-ui/composables/backdrop-surface'
import { pushToTalkTriggerKey } from '@proj-airi/stage-ui/composables/push-to-talk-trigger'
import { trackButtonPlugin } from '@proj-airi/stage-ui/directives/track-button'
import { browserAuthorizationHandler, registerAuthorizationHandler } from '@proj-airi/stage-ui/libs/auth'
import { AIRI_AI_SLOTS, AIRI_APP_ID, bindNimiShell } from '@proj-airi/stage-ui/libs/nimi-session'
import { piniaPluginTracing, setupSynced } from '@proj-airi/stage-ui/libs/pinia'
import { configureAnalyticsAdapter, startErrorReporting } from '@proj-airi/stage-ui/libs/product-signals'
import { settingsSearch } from '@proj-airi/stage-ui/libs/settings-search'
import { useSettingsAnalytics } from '@proj-airi/stage-ui/stores/settings/analytics'
import { MotionPlugin } from '@vueuse/motion'
import { createPinia } from 'pinia'
import { setupLayouts } from 'virtual:generated-layouts'
import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { handleHotUpdate, routes } from 'vue-router/auto-routes'

import App from './App.vue'

import { electronWindowBackdropUpdate } from '../shared/eventa'
import { nestFullscreenSurfaces } from './components/fullscreen/surfaces'
import { createWindowBackdropHost } from './composables/window-backdrop'
import { i18n } from './modules/i18n'
import { resolveRendererWindowContext } from './window-context'

import '@unocss/reset/tailwind.css'
import 'splitpanes/dist/splitpanes.css'
import 'vue-sonner/style.css'
import './styles/main.css'
import 'uno.css'
// Fonts
import '@proj-airi/font-cjkfonts-allseto/index.css'
import '@proj-airi/font-xiaolai/index.css'
import '@fontsource-variable/dm-sans/index.css'
import '@fontsource-variable/jura/index.css'
import '@fontsource-variable/quicksand/index.css'
import '@fontsource-variable/urbanist/index.css'
import '@fontsource-variable/comfortaa/index.css'
import '@fontsource/dm-serif-display/index.css'
import '@fontsource/gugi/index.css'
import '@fontsource/kiwi-maru/index.css'
import '@fontsource/m-plus-rounded-1c/index.css'
import '@fontsource/maple-mono/index.css'
import '@fontsource-variable/nunito/index.css'

const DESKTOP_SHELL_BOOTSTRAP: NimiShellBootstrap = {
  appId: AIRI_APP_ID,
  displayName: 'AIRI',
  surfaceTone: 'auto',
  accessMode: 'auth-required',
  carrier: 'native',
  aiSlots: [
    {
      slotId: AIRI_AI_SLOTS.chat,
      capabilityContract: 'text.generate',
      label: 'Chat Model',
      description: 'Primary conversation model for AIRI character replies.',
      required: true,
    },
    {
      slotId: AIRI_AI_SLOTS.speech,
      capabilityContract: 'audio.synthesize',
      label: 'Voice Synthesis',
      description: 'Speech model and voice used to speak AIRI character replies aloud.',
      required: false,
    },
    {
      slotId: AIRI_AI_SLOTS.transcribe,
      capabilityContract: 'audio.transcribe',
      label: 'Voice Transcription',
      description: 'Speech recognition model used to transcribe microphone recordings.',
      required: false,
    },
  ],
}

if (hasElectronRuntime() && typeof document !== 'undefined') {
  if (!document.getElementById('nimi-shell-bootstrap')) {
    const script = document.createElement('script')
    script.id = 'nimi-shell-bootstrap'
    script.type = 'application/json'
    script.textContent = JSON.stringify(DESKTOP_SHELL_BOOTSTRAP)
    ;(document.head ?? document.documentElement).appendChild(script)
  }
  const shell = ensureNimiShellMounted(document)
  if (shell) {
    const unbind = bindNimiShell(shell)
    window.addEventListener('pagehide', () => {
      unbind()
      getNimiShell()?.session?.dispose()
    }, { once: true })
  }
}

configureAnalyticsAdapter(async (options) => {
  const { loadAnalyticsProviders } = await import('@proj-airi/stage-ui/libs/product-signals/providers')
  return loadAnalyticsProviders(options)
})
registerAuthorizationHandler(browserAuthorizationHandler)

const windowContext = resolveRendererWindowContext()
const pinia = createPinia()
const synced = setupSynced({
  leadership: windowContext.leadership,
})
pinia.use(synced.pinia)
if (import.meta.env.DEV)
  pinia.use(piniaPluginTracing)

/** The app routes with layouts. A window that hosts the fullscreen mode also routes the surfaces under its own page. */
function windowRoutes(appRoutes: RouteRecordRaw[]) {
  const withLayouts = setupLayouts(appRoutes)
  return windowContext.fullscreenHost ? nestFullscreenSurfaces(withLayouts, windowContext.fullscreenHost) : withLayouts
}

const router = createRouter({
  history: createWebHashHistory(),
  // TODO: vite-plugin-vue-layouts is long deprecated, replace with another layout solution
  routes: windowRoutes(routes as RouteRecordRaw[]),
})

for (const [name, source] of Object.entries(settingsSearchModules)) {
  const path = `/${name.replace(':', '/')}`
  if (router.getRoutes().some(route => route.path === path))
    settingsSearch.provide(name, source)
}

router.beforeEach((to) => {
  if (!to.matched.length)
    return { path: to.path.startsWith('/settings') ? '/settings' : '/', replace: true }
})

if (import.meta.hot) {
  handleHotUpdate(router, (updatedRoutes) => {
    router.clearRoutes()
    for (const route of windowRoutes(updatedRoutes))
      router.addRoute(route)
  })
}

const app = createApp(App)
startErrorReporting(app, () => useSettingsAnalytics(pinia).analyticsEnabled, async (options) => {
  const { createSentryAdapter } = await import('./modules/sentry')
  return createSentryAdapter(options)
})

app
  .use(synced.vue)
  .use(MotionPlugin)
  // TODO: Fix autoAnimatePlugin type error
  .use(autoAnimatePlugin as unknown as Plugin)
  .use(router)
  .use(pinia)
  .use(PiniaColada)
  .use(i18n)
  .use(Tres)
  .use(trackButtonPlugin)
  // The stage window registers a global hold shortcut. Every window shares this app, so the settings window offers the mode too.
  .provide(pushToTalkTriggerKey, true)
  // Translucent surfaces in every window get native glass where the platform has it.
  .provide(backdropSurfaceHostKey, createWindowBackdropHost(useElectronEventaInvoke(electronWindowBackdropUpdate)))
  .mount('#app')
