import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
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
