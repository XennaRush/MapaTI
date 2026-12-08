import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Mismo origen (docs/seguridad/auth-architecture-v1.md, D-5): el navegador solo
// habla con http://localhost:5173 y Vite reenvía /api y /auth al backend. Así
// la cookie de sesión HttpOnly es de este origen y Auth0 vuelve a
// http://localhost:5173/auth/callback. El servidor de desarrollo y la vista
// previa usan exactamente ese host y puerto (FRONTEND_ORIGIN del backend) y no
// buscan otro si está ocupado (strictPort).
//
// MAPATI_BACKEND_URL (variable del shell, no se incluye en el código del
// navegador) permite apuntar a otro puerto del backend. El proxy no cambia
// Host ni Origin (changeOrigin: false): el backend compara Origin con
// FRONTEND_ORIGIN.
const backend = process.env.MAPATI_BACKEND_URL ?? 'http://localhost:3000';
const proxy = {
  '/api': { target: backend, changeOrigin: false },
  '/auth': { target: backend, changeOrigin: false },
};
const origin = { host: 'localhost', port: 5173, strictPort: true, proxy };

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
