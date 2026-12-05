/**
 * Source of the Vercel Edge function for the live analyst. `pnpm build:edge`
 * bundles this file, its workspace imports, zod and results.json into one
 * self-contained api/analyst.js, because Vercel's Edge bundler cannot follow
 * the workspace's `.ts` import paths. CI fails if api/analyst.js is stale.
 * All logic lives in packages/mmm-core/src/analyst-http.ts; this file only
 * wires the environment and the committed results.json into it.
 *
 * Env (server only, never VITE_-prefixed): NVIDIA_API_KEY, NVIDIA_MODEL,
 * NVIDIA_FALLBACK_MODEL, ANALYST_ENABLED (set "false" to switch off),
 * IP_HASH_SALT, ALLOWED_ORIGINS, optional UPSTASH_REDIS_REST_URL and
 * UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL and KV_REST_API_TOKEN).
 */
import { createAnalystHandler } from '../packages/mmm-core/src/analyst-http.ts';
import type { Results } from '../packages/mmm-core/src/schema.ts';
import results from '../apps/web/public/data/results.json' with { type: 'json' };

// The runtime line (`export const config = { runtime: 'edge' }`) is appended
// verbatim by scripts/build-edge.ts: Vercel detects it only as that literal,
// and minifying would rename it.

const handler = createAnalystHandler({ results: results as unknown as Results, env: process.env });

// Named Web handlers: Vercel calls these with a Request on both the Edge and
// Node runtimes (a default export that returns a Response hangs on Node).
export function GET(req: Request): Promise<Response> {
  return handler(req);
}
export function POST(req: Request): Promise<Response> {
  return handler(req);
}
