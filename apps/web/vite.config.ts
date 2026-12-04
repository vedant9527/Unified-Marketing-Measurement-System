import { readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Serves /api/analyst in `vite dev` with the same handler the Edge function
 * uses. Reads NVIDIA_API_KEY and the other analyst settings from the shell
 * environment; without a key the endpoint reports itself off.
 */
function analystDev(): Plugin {
  let handle: ((req: Request) => Promise<Response>) | null = null;
  return {
    name: 'analyst-dev',
    configureServer(server) {
      server.middlewares.use('/api/analyst', async (req, res) => {
        if (!handle) {
          // loaded through Vite so the workspace TypeScript is transpiled; dev only, never in the build
          const { createAnalystHandler } = (await server.ssrLoadModule('@overclaim/mmm-core/analyst-http')) as typeof import('@overclaim/mmm-core/analyst-http');
          const { resultsSchema } = (await server.ssrLoadModule('@overclaim/mmm-core/schema')) as typeof import('@overclaim/mmm-core/schema');
          handle = createAnalystHandler({
            results: resultsSchema.parse(JSON.parse(readFileSync(new URL('./public/data/results.json', import.meta.url), 'utf8'))),
            env: process.env,
          });
        }
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        const request = new Request(`http://${req.headers.host}/api/analyst`, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
        });
        const response = await handle(request);
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        if (response.body) for await (const c of response.body) res.write(c);
        res.end();
      });
    },
  };
}

export default defineConfig({ plugins: [react(), tailwindcss(), analystDev()] });
