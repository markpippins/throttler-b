import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

import { surfaceFeedDevPlugin } from './src/surface/dev/surfaceFeedDev';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = Number(process.env.PORT) || 4211;
const allowedHosts = (process.env.NEXUS_UI_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  // The feed plugin applies to the dev server only; it is absent from the
  // production build. Production feeds come from VITE_SURFACE_SRV_URL.
  plugins: [react(), tailwindcss(), surfaceFeedDevPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('SurfaceBuilder')) return 'surface-builder';
          if (id.includes('node_modules')) {
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) {
              return 'vendor-react';
            }
            return 'vendor';
          }
          if (id.includes('/typescript/projection-core/') || id.includes('/typescript/solscript/')) {
            return 'projection-core';
          }
          if (id.includes('/src/surface/') || id.includes('GovernedMutationAffordance')) {
            return 'surface-ui';
          }
          if (id.includes('/src/components/dialogs/')) {
            return 'app-dialogs';
          }
          if (id.includes('/src/components/FileExplorerPane') || id.includes('/src/components/DetailPane')) {
            return 'app-explorer';
          }
        },
      },
    },
  },
  resolve: {
    alias: {
      '@nexus/solscript': path.resolve(__dirname, './typescript/solscript/src/index.ts'),
      '@nexus/projection-core': path.resolve(__dirname, './typescript/projection-core/src/index.ts'),
    },
  },
  server: {
    proxy: {
      '/api/fleet': {
        target: process.env.VITE_NEBULA_SRV_URL || 'http://127.0.0.1:3101',
        changeOrigin: true,
      },
    },
    // Hosts accepted by Vite's Host-header check. It refuses unknown Host
    // values even when bound to 0.0.0.0, so the LAN name comes from the
    // environment (bin/start-nexus-uis.sh installs it) rather than the repo.
    // When NEXUS_UI_ALLOWED_HOSTS is unset, Vite's default localhost/IP check
    // applies instead of an empty allow-list.
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
    host: '0.0.0.0',
    port,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port,
  },
});
