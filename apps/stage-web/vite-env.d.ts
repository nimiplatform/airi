/// <reference types="vite/client" />
/// <reference types="unplugin-yaml/types" />
/// <reference types="../../vite-env.d.ts" />

interface ImportMetaEnv {
  readonly VITE_APP_TARGET_HUGGINGFACE_SPACE: string
  // more env variables...
}

declare const __NIMI_APP_WEB_CONFIG__: import('@nimiplatform/kit/auth/app/web').NimiRemoteAppConfig
