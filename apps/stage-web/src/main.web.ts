import en from '@proj-airi/i18n/locales/en/stage.yaml'
import zh from '@proj-airi/i18n/locales/zh-Hans/stage.yaml'

import { createWebNimiAppSession } from '@nimiplatform/kit/auth/app/web'
import { bindNimiSession } from '@proj-airi/stage-ui/libs/nimi-session'
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'

import NimiWebApp from './nimi-web-app.vue'

import '@unocss/reset/tailwind.css'
import './styles/main.css'
import 'uno.css'

const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
const session = createWebNimiAppSession({ ...__NIMI_APP_WEB_CONFIG__, language })
const unbind = bindNimiSession(session)
void session.start()

const stage = language === 'zh' ? zh : en
const app = createApp(NimiWebApp)
app.use(createI18n({ legacy: false, locale: language, messages: { [language]: { stage } } }))
app.mount('#app')
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.unmount()
    unbind()
    session.dispose()
  })
}
