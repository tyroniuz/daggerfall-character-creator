/* Daggerfall Forge v2 — paints portraits with FLUX.1-schnell on Workers AI.
   Bindings: AI (Workers AI), QUOTA (KV namespace).
   v2 adds honest error reporting: any failure returns JSON with the real
   error detail, and a separate "hits" counter records whether a /generate
   request reached the Worker at all (separates CORS/preflight failures
   from Workers AI failures). */

const MODEL = '@cf/black-forest-labs/flux-1-schnell';
const DAILY_CAP = 44;
const ORIGIN = 'https://daggerfall.ai-weaver.com';

function cors(extra) {
  return Object.assign({
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  }, extra || {});
}
function todayKey() { return 'count:' + new Date().toISOString().slice(0, 10); }
function hitsKey() { return 'hits:' + new Date().toISOString().slice(0, 10); }

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });
    const url = new URL(request.url);

    if (url.pathname === '/quota') {
      const used = parseInt((await env.QUOTA.get(todayKey())) || '0', 10);
      const hits = parseInt((await env.QUOTA.get(hitsKey())) || '0', 10);
      return Response.json(
        { used, hits, cap: DAILY_CAP, remaining: Math.max(0, DAILY_CAP - used) },
        { headers: cors() }
      );
    }

    if (url.pathname === '/generate' && request.method === 'POST') {
      try {
        const hits = parseInt((await env.QUOTA.get(hitsKey())) || '0', 10);
        ctx.waitUntil(env.QUOTA.put(hitsKey(), String(hits + 1), { expirationTtl: 60 * 60 * 48 }));

        const used = parseInt((await env.QUOTA.get(todayKey())) || '0', 10);
        if (used >= DAILY_CAP) {
          return Response.json({ error: 'forge_resting' }, { status: 429, headers: cors() });
        }
        let body;
        try { body = await request.json(); } catch (e) {
          return Response.json({ error: 'bad_request' }, { status: 400, headers: cors() });
        }
        const prompt = String(body.prompt || '').slice(0, 2000);
        if (!prompt) return Response.json({ error: 'no_prompt' }, { status: 400, headers: cors() });
        const seed = Math.abs(parseInt(body.seed || '0', 10) || 0) % 1000000;
        const width = [768, 832, 896, 1024].includes(body.width) ? body.width : 1024;
        const height = [1024, 1152, 1216, 1280].includes(body.height) ? body.height : 1280;

        const result = await env.AI.run(MODEL, { prompt, seed, width, height, num_steps: 4 });
        ctx.waitUntil(env.QUOTA.put(todayKey(), String(used + 1), { expirationTtl: 60 * 60 * 48 }));

        if (result && typeof result === 'object' && typeof result.image === 'string') {
          const bin = atob(result.image);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return new Response(bytes, { headers: cors({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }) });
        }
        return new Response(result, { headers: cors({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }) });
      } catch (e) {
        return Response.json(
          { error: 'worker_error', detail: String((e && e.message) || e) },
          { status: 500, headers: cors() }
        );
      }
    }

    return new Response('Daggerfall Forge — the forge is lit.', {
      status: 200,
      headers: cors({ 'Content-Type': 'text/plain' })
    });
  }
};
