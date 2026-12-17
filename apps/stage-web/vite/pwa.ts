import { VitePWA } from 'vite-plugin-pwa'

export function stageWebPwa() {
  return VitePWA({
    // Keep virtual:pwa-register available in Vite dev while the Nimi host owns caching and updates.
    integration: {
      configureOptions(config, options) {
        options.disable = config.mode === 'web-release' || config.mode === 'managed-web'
          || Object.hasOwn(config.define ?? {}, '__NIMI_APP_WEB_CONFIG__')
      },
    },
    registerType: 'prompt',
    includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
    manifest: {
      name: 'AIRI',
      short_name: 'AIRI',
      icons: [
        {
          src: '/web-app-manifest-192x192.png',
          sizes: '192x192',
          type: 'image/png',
        },
        {
          src: '/web-app-manifest-512x512.png',
          sizes: '512x512',
          type: 'image/png',
        },
        {
          purpose: 'maskable',
          sizes: '192x192',
          src: '/maskable_icon_x192.png',
          type: 'image/png',
        },
        {
          purpose: 'maskable',
          sizes: '512x512',
          src: '/maskable_icon_x512.png',
          type: 'image/png',
        },
      ],
    },
    workbox: {
      maximumFileSizeToCacheInBytes: 64 * 1024 * 1024,
      // The WebAssembly files are over 80% of the build (DuckDB alone ships
      // three variants and a browser loads one). Precaching them downloads
      // them all at install, so they are cached on first use instead.
      globIgnores: ['**/*.wasm'],
      runtimeCaching: [
        {
          urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
          // The file names carry a content hash, so a cached file never goes stale.
          handler: 'CacheFirst',
          options: {
            cacheName: 'wasm',
            expiration: { maxEntries: 8 },
          },
        },
      ],
      // Cloudflare redirects /index.html to /. Cache the canonical response
      // so navigation fallbacks never replay a redirected response.
      modifyURLPrefix: { 'index.html': './' },
      navigateFallback: './',
      navigateFallbackDenylist: [
        /^\/docs\//,
        /^\/ui\//,
        /^\/remote-assets\//,
        /^\/api\//,
        /^\/bff\//,
        /^\/cloud\//,
        /^\/ws\//,
      ],
    },
  })
}
