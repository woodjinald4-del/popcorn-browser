import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Renderer build: React + Vite. Output goes to dist/renderer so the Electron
// main process can load it from disk in production (see src/main/main.js).
export default defineConfig({
  plugins: [react()],
  // Relative base so the built HTML works when loaded from file:// by Electron.
  base: './',
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
