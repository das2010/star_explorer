import { defineConfig } from 'vite';
import { assetRevision } from './scripts/asset-revision.mjs';
const virtualId = '\0virtual:static-asset-version';
export default defineConfig({
  plugins: [{
    name: 'static-asset-version',
    resolveId(id) { if (id === 'virtual:static-asset-version') return virtualId; },
    load(id) { if (id === virtualId) return `export default ${JSON.stringify(assetRevision(process.cwd()))};`; },
    handleHotUpdate(ctx) {
      const file = ctx.file.replaceAll('\\', '/');
      if ((file.includes('/src/') && file.endsWith('.ts')) || ['/package-lock.json', '/dev/bake-resources.ts', '/scripts/bake-resources.mjs'].some(path => file.endsWith(path))) {
        const module = ctx.server.moduleGraph.getModuleById(virtualId);
        if (module) ctx.server.moduleGraph.invalidateModule(module);
        ctx.server.ws.send({ type: 'full-reload' });
      }
    },
  }],
  server: { port: 5173, watch: { ignored: ['**/public/textures/**', '**/.shots/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
