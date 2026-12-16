import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 개발 중에는 /api를 서버(3000)로 넘긴다. 배포에서는 Express가 같은 포트에서 dist를 서빙한다.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
