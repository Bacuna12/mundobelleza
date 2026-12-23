// Búsqueda de productos por código de barras (Open Beauty Facts / Open Food Facts) y escáner con cámara.
const HOSTS = ['world.openbeautyfacts.org', 'world.openfoodfacts.org'];
const IMG_OK = /^https:\/\/(images|static)\.(openbeautyfacts|openfoodfacts)\.org\//;
const cache = new Map();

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
