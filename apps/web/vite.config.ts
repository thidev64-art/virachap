import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // En dev, /v1 est relayé vers l'API : même origine → cookie de refresh SameSite=Strict OK.
  const target = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3000';
  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: true,
      // Tunnel Cloudflare temporaire (tests sur téléphone en https, webhooks des fournisseurs).
      allowedHosts: ['.trycloudflare.com'],
      proxy: { '/v1': { target, changeOrigin: false } },
    },
    preview: { proxy: { '/v1': { target, changeOrigin: false } } },
    build: {
      target: 'es2022',
      sourcemap: true,
      rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom', 'react-dom/client', 'react-router'], icons: ['@phosphor-icons/react'] } } },
    },
  };
});
