/* Daggerfall Forge v4 — paints portraits with FLUX.1-schnell on Workers AI.
   Bindings: AI (Workers AI), QUOTA (KV namespace).
   v4 fix (Dec 23): the binding's schema for flux-1-schnell accepts ONLY
   { prompt } — seed/width/height/num_steps are rejected (error 5006,
   proven by the v3 /selftest). So the forge sends the prompt alone.
   Keeps: honest error JSON, hits counter, lastError memory, /selftest. */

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
      const lastError = await env.QUOTA.get('lasterror');
      return Response.json(
        { used, hits, cap: DAILY_CAP, remaining: Math.max(0, DAILY_CAP - used), lastError },
        { headers: cors() }
      );
    }

    if (url.pathname === '/selftest') {
      try {
        const r = await env.AI.run(MODEL, { prompt: 'a red apple on a table' });
        const kind = r && r.constructor ? r.constructor.name : typeof r;
        return Response.json({ ok: true, resultType: kind, hasImage: !!(r && typeof r.image === 'string') }, { headers: cors() });
      } catch (e) {
        return Response.json({ ok: false, detail: String((e && e.message) || e) }, { headers: cors() });
      }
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

        const result = await env.AI.run(MODEL, { prompt });
        ctx.waitUntil(env.QUOTA.put(todayKey(), String(used + 1), { expirationTtl: 60 * 60 * 48 }));

        if (result && typeof result === 'object' && typeof result.image === 'string') {
          const bin = atob(result.image);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return new Response(bytes, { headers: cors({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }) });
        }
        return new Response(result, { headers: cors({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }) });
      } catch (e) {
        const detail = String((e && e.message) || e);
        ctx.waitUntil(env.QUOTA.put('lasterror', detail, { expirationTtl: 60 * 60 * 48 }));
        return Response.json(
          { error: 'worker_error', detail },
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
