import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

function injectSwPrecacheAssets() {
  return {
    name: 'bandu-sw-precache',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(swPath) || !fs.existsSync(assetsDir)) return;

      const builtAssets = fs
        .readdirSync(assetsDir)
        .sort()
        .map((name) => `  './assets/${name}',`)
        .join('\n');

      const swSrc = fs.readFileSync(swPath, 'utf-8');
      if (swSrc.includes('/* __VITE_PRECACHE_ASSETS__ */')) {
        fs.writeFileSync(
          swPath,
          swSrc.replace('/* __VITE_PRECACHE_ASSETS__ */', builtAssets),
          'utf-8',
        );
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), injectSwPrecacheAssets()],
  test: {
    environment: 'jsdom',
  },
});
