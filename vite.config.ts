import { defineConfig } from 'vite';

// In dev, Vite serves the client on :5173 and forwards the WebSocket to the game server on :3000.
export default defineConfig({
  server: {
    host: true,
    proxy: { '/ws': { target: 'ws://localhost:3000', ws: true } },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
});
