import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// El backend solo admite por CORS el origen configurado en FRONTEND_ORIGIN
// (backend/.env.example: http://localhost:5173). Por eso el servidor de
// desarrollo y la vista previa usan exactamente ese host y ese puerto, y no
// buscan otro puerto si está ocupado (strictPort).
const origin = { host: 'localhost', port: 5173, strictPort: true };

export default defineConfig({
  plugins: [react()],
  server: origin,
  preview: origin,
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
