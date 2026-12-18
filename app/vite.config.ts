/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages: a user site (name.github.io) is served at "/", a project site at "/<repo>/".
// The deploy workflow sets BASE_PATH from actions/configure-pages.
const base = process.env.BASE_PATH ? `${process.env.BASE_PATH.replace(/\/$/, '')}/` : '/'
function bankOrigin(variable: string) {
  const value = process.env[variable]
  if (!value) return null
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error(`${variable} must be an HTTPS origin.`)
  }
  return url.origin
}
const sandboxProxy = bankOrigin('BANK_SANDBOX_PROXY_URL')
const realProxy = bankOrigin('BANK_REAL_PROXY_URL')

export default defineConfig(({ mode }) => ({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) ?? 'dev'),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __BANK_SANDBOX_PROXY_URL__: JSON.stringify(mode === 'test' ? 'https://proxy.test' : sandboxProxy ?? ''),
    __BANK_REAL_PROXY_URL__: JSON.stringify(realProxy ?? ''),
  },
  plugins: [
    {
      name: 'onelife-content-security-policy',
      apply: 'build',
      transformIndexHtml: {
        order: 'pre',
        handler: () => [{
          tag: 'meta',
          injectTo: 'head-prepend',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: [
              "default-src 'self'",
              "object-src 'none'",
              "base-uri 'none'",
              "form-action 'self'",
              "img-src 'self' data:",
              "style-src 'self' 'unsafe-inline'",
              sandboxProxy || realProxy ? "script-src 'self' https://cdn.plaid.com/link/v2/stable/link-initialize.js" : "script-src 'self'",
              sandboxProxy || realProxy ? 'frame-src https://cdn.plaid.com' : "frame-src 'none'",
              ["connect-src 'self'", sandboxProxy, sandboxProxy && 'https://sandbox.plaid.com',
                realProxy, realProxy && 'https://production.plaid.com'].filter(Boolean).join(' '),
            ].join('; '),
          },
        }],
      },
    },
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'OneLife',
        short_name: 'OneLife',
        description: 'Your personal dashboard for health, money and fun.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0a0f14',
        theme_color: '#0a0f14',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg}'],
        navigateFallback: 'index.html',
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
}))
