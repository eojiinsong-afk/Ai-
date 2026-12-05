import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** 화면(src/web)을 web-dist 로 만든다. 개발 중(npm run dev)에는 /api·/files 요청을 서버(4310)로 넘긴다 */
const api = `http://127.0.0.1:${process.env.PORT ?? 4310}`;

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../web-dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: { '/api': { target: api, changeOrigin: false }, '/files': api },
  },
});
