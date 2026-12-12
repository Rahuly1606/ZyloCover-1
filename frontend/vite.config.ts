import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const health: Connect.NextHandleFunction = (req, res, next) => {
  if (req.url?.split('?')[0] !== '/healthz') return next();
  res.writeHead(200, {
    'Content-Type': 'text/plain',
    'Cache-Control': 'no-store',
  });
  res.end('ready\n');
};
const frontendHealth: Plugin = {
  name: 'zylocover-liveness',
  configureServer(server) {
    server.middlewares.use(health);
  },
  configurePreviewServer(server) {
    server.middlewares.use(health);
  },
};
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'API_');
  const proxy = {
    '/api/': {
      target: env.API_PROXY_TARGET || 'http://127.0.0.1:4000',
      changeOrigin: false,
    },
  };
  return {
    plugins: [react(), frontendHealth],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
  };
});
