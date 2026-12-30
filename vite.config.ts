import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const THREE_CDN_BASE = 'https://cdn.jsdelivr.net/npm/three@0.160.0';

export default defineConfig(() => {
  return {
    base: process.env.VITE_BASE_URL || '/',
    plugins: [
      {
        name: 'externalize-cdn-three-importmap',
        enforce: 'pre',
        resolveId(source) {
          if (source === 'three') {
            return {
              id: `${THREE_CDN_BASE}/build/three.module.js`,
              external: true,
            };
          }
          if (source.startsWith('three/addons/')) {
            return {
              id: `${THREE_CDN_BASE}/examples/jsm/${source.slice('three/addons/'.length)}`,
              external: true,
            };
          }
          return null;
        },
      },
      react(),
      tailwindcss(),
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
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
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
