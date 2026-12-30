/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { basisCsp } from './scripts/basis-csp.ts';

const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  // Die Vorschau im Browser liegt auf GitHub Pages in einem Unterordner
  base: process.env.SV_BASE ?? '/',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), basisCsp()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/.render/**', '**/.toolchain/**', '**/.assets-src/**'] } },
  // WebView2 unter Windows, WebKitGTK unter Linux
  build: { target: ['chrome120', 'safari16.4'], chunkSizeWarningLimit: 1600, assetsInlineLimit: 0, license: { fileName: 'licenses.json' } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
