import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'app'),
  publicDir: false,
  base: './',
  plugins: [react()],
  build: {
    target: ['es2020', 'safari14'],
    outDir: __dirname,
    emptyOutDir: false,
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (
            norm.includes('/node_modules/react/') ||
            norm.includes('/node_modules/react-dom/') ||
            norm.includes('/node_modules/scheduler/')
          ) {
            return 'react';
          }
          if (norm.includes('/node_modules/@supabase/')) {
            return 'supabase';
          }
          if (norm.includes('/node_modules/lucide-react/')) {
            return 'icons';
          }
          return undefined;
        }
      }
    }
  }
});
