/**
 * Proxy da API Anthropic — Cloudflare Worker
 * -------------------------------------------------------------
 * Guarda a chave da API como SEGREDO no servidor, para que os
 * funcionários usem o chat sem nunca ver a chave.
 *
 * Variáveis (Settings → Variables no painel do Worker, ou wrangler):
 *   ANTHROPIC_API_KEY  (secret, obrigatório)  chave sk-ant-...
 *   ACCESS_CODE        (secret, opcional)     código que o usuário informa no chat
 *   ALLOWED_ORIGINS    (opcional)             ex.: https://suaempresa.github.io
 *                                              (vários separados por vírgula; padrão "*")
 *   ALLOWED_MODELS     (opcional)             ex.: claude-sonnet-5-5,claude-haiku-5-5
 *   MAX_TOKENS_CAP     (opcional)             ex.: 8192 — teto de tokens de saída
 */
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
    const allowOrigin = allowed.includes('*') ? '*' : (allowed.includes(origin) ? origin : '');

    const cors = {
      'Access-Control-Allow-Origin': allowOrigin || 'null',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, anthropic-version, x-access-code',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };
    const reply = (status, message) =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'proxy_error', message } }), {
        status, headers: { ...cors, 'content-type': 'application/json' }
      });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!allowOrigin) return reply(403, 'Origem não permitida.');
    if (!env.ANTHROPIC_API_KEY) return reply(500, 'Proxy sem ANTHROPIC_API_KEY configurada.');
    if (env.ACCESS_CODE && request.headers.get('x-access-code') !== env.ACCESS_CODE) {
      return reply(401, 'Código de acesso inválido.');
    }

    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    if (route !== 'POST /v1/messages' && route !== 'GET /v1/models') return reply(404, 'Rota não permitida.');

    let body;
    if (request.method === 'POST') {
      let payload;
      try { payload = await request.json(); } catch { return reply(400, 'JSON inválido.'); }

      if (env.ALLOWED_MODELS) {
        const list = env.ALLOWED_MODELS.split(',').map((s) => s.trim());
        if (!list.includes(payload.model)) return reply(403, `Modelo não liberado: ${payload.model}`);
      }
      const cap = parseInt(env.MAX_TOKENS_CAP || '0', 10);
      if (cap > 0 && (!payload.max_tokens || payload.max_tokens > cap)) payload.max_tokens = cap;
      body = JSON.stringify(payload);
    }

    const upstream = await fetch('https://api.anthropic.com' + url.pathname + url.search, {
      method: request.method,
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': request.headers.get('anthropic-version') || '2023-06-01'
      },
      body
    });

    let respBody = upstream.body;
    // Se ALLOWED_MODELS estiver definido, a lista de modelos devolvida também é filtrada
    if (route === 'GET /v1/models' && env.ALLOWED_MODELS && upstream.ok) {
      const list = env.ALLOWED_MODELS.split(',').map((s) => s.trim());
      const json = await upstream.json();
      json.data = (json.data || []).filter((m) => list.includes(m.id));
      respBody = JSON.stringify(json);
    }

    const headers = new Headers();
    headers.set('content-type', upstream.headers.get('content-type') || 'application/json');
    headers.set('cache-control', 'no-store');
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(respBody, { status: upstream.status, headers });
  }
};
