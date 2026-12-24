import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The real 3Z0 Express server. Override with VITE_API_TARGET=http://host:port.
// If it isn't running, the app detects that once and switches to demo data.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_API_TARGET || 'http://localhost:3000';
  return {
    // Production assets live under /app-shell/ so they don't collide with
    // public/assets. The dev server stays at / so `npm run dev` is unchanged.
    base: mode === 'production' ? '/app-shell/' : '/',
    plugins: [react(), tailwindcss()],
    build: {
      outDir: '../public/app-shell',
      emptyOutDir: true,
      // Libraries change far less often than the site, so they keep their own
      // files and stay in the visitor's cache across releases.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 2 },
              { name: 'motion', test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
    server: {
      port: 5174,
      proxy: {
        '/api': { target, changeOrigin: true },
        '/uploads': { target, changeOrigin: true },
      },
    },
  };
});
