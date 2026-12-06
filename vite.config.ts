import { defineConfig } from 'vite';
export default defineConfig({ server: { port: 5173, watch: { ignored: ['**/public/textures/**'] } }, build: { target: 'es2022', chunkSizeWarningLimit: 2000 } });
