import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    exclude: ['jassub']
  },
  worker: {
    format: 'es'
  },
  build: {
    target: 'esnext'
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3001'
    }
  }
});
