// Worker de Mundobelleza: sirve la tienda (archivos de /public) y una API mínima solo para administradores.
// Secreto necesario para buscar fotos: SERPER_API_KEY (se guarda en Cloudflare, nunca en el código).
const MAX_BYTES = 5_000_000;
const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EVITAR = /(^|\.)(pinterest|facebook|fbsbx|instagram|tiktok|youtube|ytimg)\./i;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function esAdmin(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  try {
    const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_KEY, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return false;
    return (await r.json()).app_metadata?.role === 'admin';
  } catch { return false; }
}

const urlSegura = (raw, env) => {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const http = env.PERMITIR_HTTP === '1' && u.protocol === 'http:';
  if (u.protocol !== 'https:' && !http) return null;
  if (!http) {
    const h = u.hostname.toLowerCase();
    if (u.port && u.port !== '443') return null;
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') || h.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  }
  return u;
};

async function fotos(url, env) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
  if (!q) return json({ error: 'Falta el texto a buscar' }, 400);
  if (!env.SERPER_API_KEY) return json({ error: 'sin_clave' }, 501);
  const r = await fetch(env.SEARCH_URL || 'https://google.serper.dev/images', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': env.SERPER_API_KEY },
    body: JSON.stringify({ q, gl: 'co', hl: 'es', num: 10 }), signal: AbortSignal.timeout(12000),
  });
  if (r.status === 401 || r.status === 403) return json({ error: 'clave_invalida' }, 502);
  if (r.status === 429 || r.status === 402) return json({ error: 'sin_creditos' }, 429);
  if (!r.ok) return json({ error: 'busqueda_fallo' }, 502);
  const data = await r.json();
  const images = (data.images || []).map(i => ({ url: i.imageUrl, thumb: i.thumbnailUrl, w: i.imageWidth, h: i.imageHeight, title: i.title || '', source: i.source || '', domain: i.domain || '' }))
    .filter(i => urlSegura(i.url, env) && !EVITAR.test(i.domain || new URL(i.url).hostname));
  return json({ images });
}

async function imagen(url, env) {
  const u = urlSegura(url.searchParams.get('url') || '', env);
  if (!u) return json({ error: 'Enlace no válido' }, 400);
  const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; MundobellezaBot/1.0)', accept: 'image/*' }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) return json({ error: 'No se pudo descargar la imagen' }, 502);
  const tipo = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TIPOS.has(tipo)) return json({ error: 'Formato no admitido (usa JPG, PNG o WebP)' }, 415);
  if (Number(r.headers.get('content-length')) > MAX_BYTES) return json({ error: 'La imagen pesa más de 5 MB' }, 413);
  const reader = r.body.getReader(), partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) { await reader.cancel(); return json({ error: 'La imagen pesa más de 5 MB' }, 413); }
    partes.push(value);
  }
  return new Response(new Blob(partes, { type: tipo }), { headers: { 'content-type': tipo, 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      if (req.method !== 'GET') return json({ error: 'Método no permitido' }, 405);
      if (!(await esAdmin(req, env))) return json({ error: 'No autorizado' }, 401);
      if (url.pathname === '/api/estado') return json({ busqueda: !!env.SERPER_API_KEY });
      if (url.pathname === '/api/fotos') return await fotos(url, env);
      if (url.pathname === '/api/imagen') return await imagen(url, env);
      return json({ error: 'No existe' }, 404);
    } catch { return json({ error: 'Error interno' }, 500); }
  },
};
