/* Daggerfall Forge — a tiny Cloudflare Worker that paints character portraits
   with FLUX.1-schnell on Workers AI (Ty's own free daily allotment).
   Bindings needed (set in the Cloudflare dashboard):
     AI    -> Workers AI
     QUOTA -> KV namespace (counts generations per UTC day)
   The daily cap keeps us safely inside the free 10,000-neuron daily
   allowance: 1024x1280 at 4 steps costs ~216 neurons, so 44 generations
   ≈ 9,500 neurons. A hero = 2 generations (portrait + full body). */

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

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });
    const url = new URL(request.url);

    if (url.pathname === '/quota') {
      const used = parseInt((await env.QUOTA.get(todayKey())) || '0', 10);
      return Response.json(
        { used, cap: DAILY_CAP, remaining: Math.max(0, DAILY_CAP - used) },
        { headers: cors() }
      );
    }

    if (url.pathname === '/generate' && request.method === 'POST') {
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
      return new Response(result, {
        headers: cors({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
      });
    }

    return new Response('Daggerfall Forge — the forge is lit.', {
      status: 200,
      headers: cors({ 'Content-Type': 'text/plain' })
    });
  }
};
