import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  const pkgJsonPath = path.resolve(__dirname, 'package.json');
  let rawPkgVersion = '1.0.0';
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { version?: string };
    if (parsed.version && parsed.version !== '0.0.0') {
      rawPkgVersion = parsed.version;
    }
  } catch {
    // fallback to 1.0.0
  }
  const appVersion = (process.env.VITE_APP_VERSION || rawPkgVersion).replace(/^v/i, '');
  const buildDateIso = new Date().toISOString();
  const enablePwaInDev = process.env.VITE_ENABLE_PWA_DEV === 'true';

  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD_DATE__: JSON.stringify(buildDateIso),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'icon-painel-192.png',
          'icon-painel-512.png',
          'icon-entregador-192.png',
          'icon-entregador-512.png',
          'manifest-painel.webmanifest',
          'manifest-entregador.webmanifest',
          'offline.html',
          'firebase-messaging-sw.js',
        ],
        manifest: {
          id: '/',
          name: 'EntregaJá — Delivery Multi-Estabelecimento',
          short_name: 'EntregaJá',
          description:
            'Peça em restaurantes e lojas locais com link próprio, acompanhe em tempo real e pague direto por Pix, dinheiro ou cartão na entrega.',
          lang: 'pt-BR',
          dir: 'ltr',
          theme_color: '#EA1D2C',
          background_color: '#FAFAF8',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          shortcuts: [
            {
              name: 'Explorar lojas',
              short_name: 'Explorar',
              url: '/',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Meus cupons',
              short_name: 'Cupons',
              url: '/carteira',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
        },
        workbox: {
          // Prompt mode: wait for explicit SKIP_WAITING from the UI, then claim clients immediately
          // so controllerchange fires reliably without losing user state.
          skipWaiting: false,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: [
            '**/restricted-*.js',
            '**/restricted-*.css',
            '**/manifest-painel.webmanifest',
            '**/manifest-entregador.webmanifest',
          ],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//, /\/offline\.html$/],
          runtimeCaching: [
            {
              // CRITICAL: Never cache Firestore, Auth, Cloud Functions or live order/financial APIs
              urlPattern:
                /^https:\/\/(firestore|identitytoolkit|securetoken|firebaseinstallations|fcm|.*\.cloudfunctions\.net|.*\.run\.app).*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 15,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'store-media-cache',
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          // Disabled by default in DEV / AI Studio iframe preview to prevent false SW update loops.
          // Production builds always register the Service Worker normally.
          enabled: enablePwaInDev,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (
              id.includes('/pages/MasterPanelPage') ||
              id.includes('/components/master/')
            ) {
              return 'restricted-master';
            }
            if (
              id.includes('/pages/StorePanelPage') ||
              id.includes('/components/panel/')
            ) {
              return 'restricted-panel';
            }
            if (id.includes('/pages/KitchenPage')) {
              return 'restricted-kitchen';
            }
            if (
              id.includes('/pages/CourierPage') ||
              id.includes('/components/courier/')
            ) {
              return 'restricted-courier';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/lucide-react') || id.includes('node_modules/framer-motion') || id.includes('node_modules/qrcode.react')) {
              return 'vendor-ui';
            }
            return undefined;
          },
        },
      },
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
