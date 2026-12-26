import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: 'localhost' },
  // assetsInlineLimit 0: fonts stay as files, so the CSP needs no data: font source.
  build: { target: 'es2022', sourcemap: false, outDir: 'dist', emptyOutDir: true, assetsInlineLimit: 0 },
});
