import { Hono } from 'hono';
import { cors } from 'hono/cors';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const registeredOrigins = new Map();

function buildOriginHeaders(srcCode, targetUrl) {
  const host = new URL(targetUrl).hostname;
  const h = { 'User-Agent': UA };
  const val = registeredOrigins.get(String(srcCode || '').toLowerCase());
  if (val === 'self') {
    h.Referer = `https://${host}/`;
    h.Origin = `https://${host}`;
  } else if (val) {
    h.Referer = `${val}/`;
    h.Origin = val;
  }
  return h;
}

function makeProxyUrl(srcCode, rawUrl) {
  return `/api/proxy?src=${encodeURIComponent(srcCode)}&url=${encodeURIComponent(rawUrl)}`;
}

function rewriteM3u8(body, baseUrl, srcCode) {
  return body
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${makeProxyUrl(srcCode, new URL(u, baseUrl).href)}"`);
      }
      return makeProxyUrl(srcCode, new URL(trimmed, baseUrl).href);
    })
    .join('\n');
}

export function createApp() {
  const app = new Hono();
  app.use('/api/*', cors());

  app.get('/api/health', (c) => c.json({ ok: true, origins: registeredOrigins.size }));

  app.post('/api/origins', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const origins = body?.origins || {};
    for (const [k, v] of Object.entries(origins)) {
      const low = String(k).toLowerCase();
      const val = String(v || '').trim();
      if (val === 'self') {
        registeredOrigins.set(low, 'self');
      } else {
        try {
          const u = new URL(val);
          if (u.protocol === 'http:' || u.protocol === 'https:') {
            registeredOrigins.set(low, u.origin);
          }
        } catch {}
      }
    }
    return c.json({ ok: true, count: registeredOrigins.size });
  });

  app.post('/api/ext-fetch', async (c) => {
    const req = await c.req.json().catch(() => ({}));
    let parsed;
    try {
      parsed = new URL(String(req.url || ''));
    } catch {
      return c.json({ error: 'Invalid URL' }, 400);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return c.json({ error: 'Unsupported scheme' }, 400);
    }

    const headers = { ...(req.headers || {}) };
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
      headers['User-Agent'] = UA;
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Number(req.timeoutMs || 15000));
    try {
      const res = await fetch(parsed.href, {
        method: req.method || 'GET',
        headers,
        body: req.body,
        signal: ac.signal
      });
      const body = await res.text();
      clearTimeout(timer);
      const outHeaders = {};
      res.headers.forEach((v, k) => {
        outHeaders[k.toLowerCase()] = v;
      });
      return c.json({
        ok: res.ok,
        status: res.status,
        url: res.url || parsed.href,
        headers: outHeaders,
        body
      });
    } catch (e) {
      clearTimeout(timer);
      return c.json({ error: String(e) }, 502);
    }
  });

  app.get('/api/proxy', async (c) => {
    const rawUrl = c.req.query('url') || '';
    const srcParam = c.req.query('src') || '';

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return c.text('Invalid url', 400);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return c.text('Forbidden scheme', 403);
    }

    const reqHeaders = buildOriginHeaders(srcParam, parsed.href);
    const range = c.req.header('range');
    if (range) reqHeaders.Range = range;

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12000);
    try {
      const upstream = await fetch(parsed.href, { headers: reqHeaders, signal: ac.signal });
      clearTimeout(timer);
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const outHeaders = new Headers();
      outHeaders.set('Access-Control-Allow-Origin', '*');
      outHeaders.set('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
      if (ct) outHeaders.set('Content-Type', ct);

      if (ct.includes('mpegurl') || /\.m3u8(?:\?|$)/i.test(parsed.href)) {
        const text = await upstream.text();
        outHeaders.set('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        return new Response(rewriteM3u8(text, parsed.href, srcParam), { status: upstream.status, headers: outHeaders });
      }

      for (const h of ['content-range', 'accept-ranges', 'content-length', 'cache-control']) {
        const val = upstream.headers.get(h);
        if (val) outHeaders.set(h, val);
      }
      return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
    } catch (e) {
      clearTimeout(timer);
      return c.text(`Proxy error: ${e}`, 502);
    }
  });

  return app;
}

export default createApp();
