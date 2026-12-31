import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'AtithiOps — Banquet Staffing Trust OS',
          short_name: 'AtithiOps',
          description:
            'Banquet & event staffing reconciliation, purpose-bound QR attendance, and offline-safe venue operations.',
          theme_color: '#F7F5F0',
          background_color: '#F7F5F0',
          display: 'standalone',
          orientation: 'portrait',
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
        },
        workbox: {
          // Cache static shell assets ONLY — never cache /api/* or authenticated data
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          // Exclude heavy desktop-only lazy chunks so budget Android WORKER devices don't precache them
          globIgnores: [
            '**/recharts-*.js',
            '**/leaflet-*.js',
            '**/leaflet-*.css',
            '**/zipPackager-*.js',
            '**/sqlSchema-*.js',
            '**/PendingDestinationBlueprint-*.js',
            '**/pendingPublicCopy-*.js',
            '**/WaveC*.js',
            '**/WaveC*.css',
            '**/waveC*.js',
          ],
          navigateFallbackDenylist: [/^\/api\//],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          runtimeCaching: [],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // V14.28: Dev-only middleware serving live /api/v1/* routes on port 3000 (never bundled into dist/)
      {
        name: 'atithiops-product-api-dev',
        apply: 'serve',
        configureServer(server) {
          let apiPromise: Promise<{
            ctx: unknown;
            handle: (req: unknown, res: unknown, ctx: unknown) => Promise<boolean>;
          }> | null = null;
          const loadApi = () => {
            if (!apiPromise) {
              apiPromise = server.ssrLoadModule('/server/productApi.ts').then((mod) => ({
                ctx: mod.createProductApiContext(),
                handle: mod.handleProductApiRequest,
              }));
            }
            return apiPromise;
          };
          server.middlewares.use((req, res, next) => {
            if (!req.url?.startsWith('/api/v1/')) {
              next();
              return;
            }
            void loadApi()
              .then(({ctx, handle}) => handle(req, res, ctx))
              .then((handled) => {
                if (!handled) next();
              })
              .catch(() => {
                if (!res.headersSent) {
                  res.writeHead(500, {'Content-Type': 'application/json; charset=utf-8'});
                  res.end(JSON.stringify({error: 'INTERNAL_SERVER_ERROR'}));
                }
              });
          });
        },
      },
      // P2-02: Fail closed if any frontend module resolves to Node-only PostgreSQL drivers.
      {
        name: 'forbid-pg-in-frontend',
        apply: 'build',
        enforce: 'pre',
        resolveId(source: string): null {
          if (/^(pg|pg-pool|pg-protocol|pg-connection-string|pg-native)(\/|$)/.test(source)) {
            throw new Error(
              `[forbid-pg-in-frontend] Forbidden PostgreSQL driver import "${source}" in frontend bundle.`
            );
          }
          return null;
        },
      },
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      assetsInlineLimit: (filePath: string) =>
        filePath.includes('ui-kit/illustrations') || filePath.includes('ui-kit\\illustrations')
          ? false
          : undefined,
      rollupOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            const locale = id.match(/\/src\/i18n\/waveC\.(en|te|hi|ta|kn)\.ts$/);
            if (locale) return 'WaveCLocale-' + locale[1];
            if (!id.includes('node_modules')) return undefined;
            if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(id)) return 'react';
            if (/\/node_modules\/recharts\//.test(id)) return 'recharts';
            if (/\/node_modules\/leaflet\//.test(id)) return 'leaflet';
            if (/\/node_modules\/@tanstack\/react-table\//.test(id)) return 'tanstack-table';
            if (/\/node_modules\/lucide-react\//.test(id)) return 'lucide';
            return undefined;
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
