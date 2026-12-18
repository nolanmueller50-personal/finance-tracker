import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The site is served from https://<user>.github.io/finance-tracker/
export default defineConfig({
  base: '/finance-tracker/',
  plugins: [react()],
  build: { chunkSizeWarningLimit: 800 },
  test: { environment: 'node' },
});
