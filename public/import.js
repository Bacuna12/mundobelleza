import { el, cop } from './api.js';
import { cleanCode, validCode, lookup, isOpenImage } from './barcode.js';

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const ALIAS = {
  barcode: ['codigo_barras', 'codigo_de_barras', 'codigo', 'barcode', 'ean', 'upc', 'cod_barras'],
  name: ['nombre', 'producto', 'name', 'articulo'],
  category: ['categoria', 'category', 'linea'],
  price: ['precio', 'price', 'valor', 'precio_venta'],
  description: ['descripcion', 'description', 'detalle'],
  image: ['foto_url', 'foto', 'imagen', 'image', 'image_url', 'url_imagen'],
};

// Copia una foto de internet a nuestro almacenamiento. Con "proxy" (el servidor del Worker) puede descargar de cualquier sitio.
export async function copyImage(url, call, proxy) {
  let b;
  if (proxy && !isOpenImage(url)) b = await proxy(url);
  else {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('No se pudo descargar la imagen');
    b = await r.blob();
  }
  if (!/^image\/(jpeg|png|webp)$/.test(b.type) || b.size > 5e6) throw new Error('Formato de imagen no admitido');
  const name = `${crypto.randomUUID()}.${b.type.split('/')[1]}`;
  await call(`/storage/v1/object/productos/${name}`, { method: 'POST', raw: true, body: b, headers: { 'Content-Type': b.type } });
  return `${window.CONFIG.url}/storage/v1/object/public/productos/${name}`;
}

// Igual, pero si no se puede copiar deja el enlace original
export async function ownImage(url, call, proxy) {
  try { return await copyImage(url, call, proxy); } catch { return url; }
}

function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0];
  const d = [';', '\t', ','].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === d) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export async function readFile(file) {
  if (file.size > 5e6) throw new Error('El archivo es muy grande (máximo 5 MB).');
  if (/\.csv$/i.test(file.name)) return parseCSV(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Usa un archivo .xlsx (Excel) o .csv.');
  if (!window.readXlsxFile) throw new Error('No se cargó el lector de Excel. Recarga la página.');
  const out = await window.readXlsxFile(file);
  // Según la versión devuelve filas, o una lista de hojas: se usa la primera.
  return Array.isArray(out) && out[0] && !Array.isArray(out[0]) && Array.isArray(out[0].data) ? out[0].data : out;
}

function parsePrice(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  let s = String(v ?? '').trim().replace(/[^\d.,]/g, '').replace(/[.,]\d{1,2}$/, '').replace(/\D/g, '');
  return s ? Number(s) : null;
}

export function buildItems(rows, existing) {
  if (!rows.length) throw new Error('El archivo está vacío.');
  const head = rows[0].map(norm);
  const col = {};
  for (const [k, names] of Object.entries(ALIAS)) col[k] = head.findIndex(h => names.includes(h));
  if (col.barcode < 0 && col.name < 0) throw new Error('No encontré las columnas. Descarga la plantilla y usa sus títulos (codigo_barras, nombre, precio…).');
  const get = (r, k) => (col[k] >= 0 && r[col[k]] !== null && r[col[k]] !== undefined ? r[col[k]] : '');
  const seen = new Set(), items = [];
  rows.slice(1).forEach((r, i) => {
    if (r.every(c => c === null || c === undefined || String(c).trim() === '')) return;
    const it = {
      line: i + 2, barcode: cleanCode(get(r, 'barcode')), name: String(get(r, 'name')).trim().slice(0, 120),
      category: String(get(r, 'category')).trim().slice(0, 60), description: String(get(r, 'description')).trim().slice(0, 600),
      price: parsePrice(get(r, 'price')), image: String(get(r, 'image')).trim(), errors: [], notes: [],
    };
    if (it.image && !/^https:\/\//i.test(it.image)) { it.notes.push('foto_url ignorada (debe empezar por https://)'); it.image = ''; }
    if (it.barcode && !validCode(it.barcode)) it.errors.push('código de barras no válido (6 a 14 números)');
    if (it.barcode && seen.has(it.barcode)) it.errors.push('código repetido en el archivo');
    if (it.barcode) seen.add(it.barcode);
    it.existing = it.barcode ? existing.find(p => p.barcode === it.barcode) : null;
    items.push(it);
  });
  if (!items.length) throw new Error('No hay filas con datos.');
  if (items.length > 500) throw new Error('Máximo 500 productos por archivo.');
  return items;
}

// Completa nombre y foto buscando por código de barras
export async function enrich(items, progress) {
  const todo = items.filter(it => !it.errors.length && it.barcode &&
    (!it.name && !it.existing?.name || !it.image && !it.existing?.image_url));
  let done = 0, next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    while (next < todo.length) {
      const it = todo[next++];
      const r = await lookup(it.barcode);
      if (r) {
        if (!it.name && !it.existing && r.name) { it.name = r.name; it.notes.push(`nombre de ${r.source}`); }
        if (!it.image && !it.existing?.image_url && r.image) { it.lookupImage = r.image; it.notes.push(`foto de ${r.source}`); }
      } else it.notes.push('no encontrado en internet');
      progress(++done, todo.length);
    }
  }));
}

export function validate(items) {
  for (const it of items) {
    if (!it.existing) {
      if (!it.name) it.errors.push('falta el nombre');
      if (it.price === null) it.errors.push('falta el precio');
    }
    it.state = it.errors.length ? 'error' : it.existing ? 'actualiza' : 'nuevo';
  }
}

export async function commit(items, call, progress) {
  const ok = items.filter(i => !i.errors.length);
  let n = 0;
  const rows = [];
  for (const it of ok) {
    const ex = it.existing;
    let image_url = it.image || ex?.image_url || null;
    if (!it.image && !ex?.image_url && it.lookupImage) image_url = await ownImage(it.lookupImage, call);
    rows.push({
      barcode: it.barcode || null, name: it.name || ex.name, category: it.category || ex?.category || 'General',
      description: it.description || ex?.description || '', price: it.price ?? ex.price, image_url,
    });
    progress(++n, ok.length);
  }
  for (let i = 0; i < rows.length; i += 100)
    await call('/rest/v1/products?on_conflict=barcode', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: rows.slice(i, i + 100) });
  return { nuevos: ok.filter(i => !i.existing).length, actualizados: ok.filter(i => i.existing).length, errores: items.length - ok.length };
}

export function renderPreview(box, items) {
  const label = { nuevo: 'Nuevo', actualiza: 'Actualiza', error: 'Revisar' };
  box.replaceChildren(...items.map(it => el('div', { className: `line item ${it.state}` },
    el('div', { className: 'thumbbox' }, it.image || it.lookupImage || it.existing?.image_url ? el('img', { className: 'thumb', src: it.image || it.lookupImage || it.existing.image_url, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }) : el('div', { className: 'thumb empty', textContent: '—' })),
    el('div', { className: 'grow' },
      el('b', { textContent: it.name || it.existing?.name || '(sin nombre)' }),
      el('p', { className: 'muted', textContent: [it.barcode, it.category || it.existing?.category, it.price !== null ? cop(it.price) : it.existing ? cop(it.existing.price) : ''].filter(Boolean).join(' · ') }),
      el('p', { className: 'muted', textContent: `Fila ${it.line}${it.errors.length ? ' · ' + it.errors.join(', ') : ''}${it.notes.length ? ' · ' + it.notes.join(', ') : ''}` })),
    el('span', { className: `badge ${it.state}`, textContent: label[it.state] }))));
}
