// Búsqueda de productos por código de barras (Open Beauty Facts / Open Food Facts) y escáner con cámara.
const HOSTS = ['world.openbeautyfacts.org', 'world.openfoodfacts.org'];
const IMG_OK = /^https:\/\/(images|static)\.(openbeautyfacts|openfoodfacts)\.org\//;
const cache = new Map();

export const isOpenImage = u => IMG_OK.test(u);
export const cleanCode = v => String(v ?? '').replace(/\D/g, '');
export const validCode = c => /^[0-9]{6,14}$/.test(c);

export function lookup(code) {
  if (!cache.has(code)) cache.set(code, search(code));
  return cache.get(code);
}

async function search(code) {
  const variants = [code];
  if (code.length === 12) variants.push('0' + code);          // UPC-A guardado como EAN-13
  if (code.length === 13 && code[0] === '0') variants.push(code.slice(1));
  for (const c of variants) for (const host of HOSTS) {
    try {
      const r = await fetch(`https://${host}/api/v2/product/${c}.json?fields=product_name,product_name_es,brands,image_front_url,image_url`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const d = await r.json();
      if (d.status !== 1 || !d.product) continue;
      const p = d.product;
      const title = (p.product_name_es || p.product_name || '').trim();
      const brand = (p.brands || '').split(',')[0].trim();
      const name = [brand && !title.toLowerCase().includes(brand.toLowerCase()) ? brand : '', title].filter(Boolean).join(' ').slice(0, 120);
      const img = p.image_front_url || p.image_url || '';
      if (!name && !img) continue;
      return { name, image: IMG_OK.test(img) ? img : null, source: host.includes('beauty') ? 'Open Beauty Facts' : 'Open Food Facts' };
    } catch { /* intenta con el siguiente */ }
  }
  return null;
}

export const canScan = 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

// Abre la cámara y llama a onCode(código) al leer uno, o onCode(null, error). Devuelve la función para detener.
export function startScan(video, onCode) {
  let stop = false, stream;
  (async () => {
    try {
      const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (stop) return stream.getTracks().forEach(t => t.stop());
      video.srcObject = stream; await video.play();
      while (!stop) {
        const found = await det.detect(video).catch(() => []);
        if (found.length) { stop = true; onCode(found[0].rawValue); break; }
        await new Promise(r => setTimeout(r, 250));
      }
    } catch (e) { if (!stop) onCode(null, e); }
  })();
  return () => { stop = true; stream?.getTracks().forEach(t => t.stop()); video.srcObject = null; };
}

// ---- Búsqueda por nombre (Open Beauty Facts permite ~10 búsquedas por minuto)
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'con', 'para', 'por', 'en', 'x', 'al', 'un', 'una', 'und', 'unds', 'ml', 'gr', 'g', 'kg', 'lt', 'oz', 'cc', 'mg']);
const SIZE = /^x?\d+([.,]\d+)?(ml|gr|g|kg|lt|l|oz|cc|mg|und|unds)?$/;
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const tokens = s => plain(s).split(' ').filter(w => w.length >= 2 && !STOP.has(w) && !SIZE.test(w));

let lastSearch = 0;
async function slot(ms) {
  const now = Date.now(), at = Math.max(now, lastSearch + ms);
  lastSearch = at;
  if (at > now) await new Promise(r => setTimeout(r, at - now));
}

async function searchOnce(words, gap) {
  await slot(gap);
  const url = `https://world.openbeautyfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(words.join(' '))}&search_simple=1&action=process&json=1&page_size=12&fields=code,product_name,brands,image_front_url`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    return r.ok ? ((await r.json()).products || []) : [];
  } catch { return []; }
}

export async function searchByName(name) {
  const q = tokens(name);
  if (!q.length) return null;
  const gap = window.CONFIG?.searchGapMs ?? 6500;
  let list = await searchOnce(q.slice(0, 5), gap);
  if (!list.length && q.length > 3) list = await searchOnce(q.slice(0, 3), gap);
  let best = null;
  for (const p of list) {
    const img = p.image_front_url || '';
    if (!IMG_OK.test(img)) continue;
    const cand = new Set(tokens(`${p.brands || ''} ${p.product_name || ''}`));
    const score = q.filter(w => cand.has(w)).length / q.length;
    if (!best || score > best.score) best = { score, name: [p.brands?.split(',')[0], p.product_name].filter(Boolean).join(' '), image: img, source: 'Open Beauty Facts' };
  }
  return best && best.score >= 0.5 ? best : null;
}

// Ordena los resultados de la búsqueda en internet: los que más se parecen al nombre primero
function rank(name, list) {
  const q = tokens(name);
  return list
    .filter(i => (!i.w || (i.w >= 250 && i.h >= 250)) && (!i.w || (i.w / i.h > .45 && i.w / i.h < 2.3)))
    .map((i, pos) => {
      const t = new Set(tokens(`${i.title} ${i.domain}`));
      return { ...i, score: q.length ? q.filter(w => t.has(w)).length / q.length : 0, pos };
    })
    .sort((a, b) => b.score - a.score || a.pos - b.pos)
    .slice(0, 8);
}

// Foto de un producto: 1) código de barras (exacto), 2) búsqueda en internet por nombre si hay clave, 3) Open Beauty Facts por nombre
export async function findPhoto(p, { byName = true, web = null } = {}) {
  if (p.barcode) {
    const r = await lookup(p.barcode);
    if (r?.image) return { ...r, how: 'código de barras', score: 1, cands: [] };
  }
  if (!byName) return null;
  if (web && p.name) {
    const list = rank(p.name, await web(p.name));   // si falla, el error llega a quien llama
    if (list.length) return { image: list[0].url, name: list[0].title, source: list[0].domain || list[0].source, how: 'búsqueda en internet', score: list[0].score, cands: list, web: true };
  }
  const r = await searchByName(p.name);
  return r ? { ...r, how: 'nombre', cands: [] } : null;
}
