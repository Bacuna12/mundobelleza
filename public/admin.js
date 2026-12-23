import { api, cop, el } from './api.js';
import { cleanCode, validCode, lookup, canScan, startScan, findPhoto } from './barcode.js';
import { setupPhotos } from './photos.js';
import { ownImage, copyImage, readFile, buildItems, enrich, validate, commit, renderPreview } from './import.js';

const $ = id => document.getElementById(id);
const form = $('product');
let token, editing = null, products = [], lookupImage = null, pending = null;

const say = t => { $('msg').textContent = t; };
const call = (path, opts = {}) => api(path, { ...opts, token });
const run = fn => async (...a) => {
  try { say(''); await fn(...a); }
  catch (err) {
    say(err.status === 401 ? 'Tu sesión venció. Recarga la página y entra de nuevo.'
      : err.status === 409 ? 'Ya existe un producto con ese código de barras.' : err.message);
  }
};

// Servidor propio (Worker): búsqueda de fotos en internet y descarga segura. Solo responde a administradores.
const worker = path => fetch(path, { headers: { Authorization: `Bearer ${token}` } });
async function web(q) {
  const r = await worker('/api/fotos?q=' + encodeURIComponent(q));
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    const texto = { sin_clave: 'Falta activar la búsqueda en internet.', clave_invalida: 'La clave de búsqueda no es válida.', sin_creditos: 'Se acabaron las búsquedas gratis del servicio.' };
    throw Object.assign(new Error(texto[d.error] || d.error || 'Error de búsqueda'), { code: d.error });
  }
  return (await r.json()).images;
}
async function proxy(url) {
  const r = await worker('/api/imagen?url=' + encodeURIComponent(url));
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No se pudo descargar la imagen');
  return r.blob();
}
const estado = async () => { try { return (await (await worker('/api/estado')).json()).busqueda === true; } catch { return false; } };

$('login').onsubmit = run(async e => {
  e.preventDefault();
  const s = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
  if (s.user.app_metadata?.role !== 'admin') return say('Esta cuenta no tiene permiso de administrador.');
  token = s.access_token;
  e.target.reset();
  $('login').hidden = true; $('panel').hidden = false; $('logout').hidden = false;
  await load();
  setupPhotos.checkStatus();
});

setupPhotos({ call, getProducts: () => products, reload: () => load(), web, proxy, estado });

$('logout').onclick = async () => { try { await call('/auth/v1/logout', { method: 'POST' }); } catch {} location.reload(); };

async function load() {
  const [list, orders] = await Promise.all([
    call('/rest/v1/products?select=*&order=created_at.desc,id'),
    call('/rest/v1/orders?select=*&order=created_at.desc&limit=100')]);
  products = list;
  renderProducts();
  setupPhotos.refresh?.();

  $('orders').replaceChildren(...(orders.length ? orders.map(o => {
    const select = el('select', { ariaLabel: 'Estado del pedido' }, ...['nuevo', 'confirmado', 'enviado', 'entregado', 'cancelado'].map(s => el('option', { textContent: s, selected: s === o.status })));
    select.onchange = run(() => call(`/rest/v1/orders?id=eq.${o.id}`, { method: 'PATCH', body: { status: select.value } }));
    return el('div', { className: 'line' },
      el('div', { className: 'grow' },
        el('b', { textContent: `#${o.id} · ${o.customer_name} · ${cop(o.total)}` }),
        el('p', { className: 'muted', textContent: `${o.phone} · ${o.address}` }),
        el('p', { className: 'muted', textContent: o.items.map(i => `${i.qty} x ${i.name}`).join(', ') }),
        el('p', { className: 'muted', textContent: new Date(o.created_at).toLocaleString('es-CO') })),
      el('div', {}, select));
  }) : [el('p', { className: 'muted', textContent: 'Aún no hay pedidos.' })]));
}

function renderProducts() {
  const q = $('filter').value.trim().toLowerCase();
  const shown = products.filter(p => !q || p.name.toLowerCase().includes(q) || (p.barcode || '').includes(q));
  $('list').replaceChildren(...(shown.length ? shown.map(p => el('div', { className: 'line item' },
    el('div', { className: 'thumbbox' }, p.image_url ? el('img', { className: 'thumb', src: p.image_url, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }) : el('div', { className: 'thumb', textContent: '—' })),
    el('div', { className: 'grow' },
      el('b', { textContent: p.name }),
      el('p', { className: 'muted', textContent: [cop(p.price), p.category, p.barcode, p.active ? '' : 'oculto'].filter(Boolean).join(' · ') })),
    el('span', { className: 'row' },
      el('button', { className: 'ghost', textContent: 'Editar', onclick: () => edit(p) }),
      el('button', { className: 'ghost', textContent: 'Borrar', onclick: run(async () => {
        if (!confirm(`¿Borrar "${p.name}"?`)) return;
        await call(`/rest/v1/products?id=eq.${p.id}`, { method: 'DELETE' });
        await load();
      }) })))) : [el('p', { className: 'muted', textContent: 'No hay productos.' })]));
}
$('filter').oninput = renderProducts;

function edit(p) {
  editing = p; setLookup(null);
  const f = form.elements;
  for (const k of ['name', 'category', 'description', 'price']) f.namedItem(k).value = p[k];
  f.namedItem('barcode').value = p.barcode || '';
  f.namedItem('active').checked = p.active;
  showCurrent(p);
  syncGoogle();
  $('formTitle').textContent = 'Editar producto';
  form.scrollIntoView();
}

function setLookup(url) {
  lookupImage = url; if (!url) { lookupWeb = false; $('cands').replaceChildren(); }
  $('lookupImg').hidden = !url;
  if (url) { $('lookupImg').referrerPolicy = 'no-referrer'; $('lookupImg').src = url; }
}

form.onreset = () => { editing = null; setLookup(null); showCurrent(null); setTimeout(syncGoogle); $('lookupMsg').textContent = ''; $('formTitle').textContent = 'Nuevo producto'; };

function showCurrent(p) { $('currentImg').hidden = !p?.image_url; if (p?.image_url) { $('currentImg').referrerPolicy = 'no-referrer'; $('currentImg').src = p.image_url; } }
const syncGoogle = () => { $('googleImg').href = 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(form.elements.namedItem('name').value.trim() + ' ' + (form.elements.namedItem('barcode').value || '')); };
form.elements.namedItem('name').addEventListener('input', syncGoogle);

// Busca la foto del producto que se está editando (código de barras y luego nombre) y muestra opciones
let lookupWeb = false;
function showCands(list) {
  $('cands').replaceChildren(...list.map((c, i) => el('button', { type: 'button', className: 'cand', title: `${c.title} · ${c.domain || c.source}`, onclick: () => { setLookup(c.url); lookupWeb = true; $('lookupMsg').textContent = `Elegida: ${c.title}. Pulsa Guardar.`; } },
    el('img', { src: c.thumb || c.url, alt: c.title, loading: 'lazy', referrerPolicy: 'no-referrer' }))));
}
$('autoPhoto').onclick = run(async () => {
  const f = form.elements, name = f.namedItem('name').value.trim(), barcode = cleanCode(f.namedItem('barcode').value);
  if (!name && !barcode) return void ($('lookupMsg').textContent = 'Escribe el nombre o el código primero.');
  $('lookupMsg').textContent = 'Buscando foto…'; $('cands').replaceChildren();
  let r;
  try { r = await findPhoto({ name, barcode }, { web }); }
  catch (e) { if (e.code === 'sin_clave') r = await findPhoto({ name, barcode }); else throw e; }
  if (!r) { $('lookupMsg').textContent = 'No encontré foto. Usa "Buscar esta foto en Google Imágenes", copia el enlace de la imagen y pégalo en el campo de enlace.'; return; }
  setLookup(r.image); lookupWeb = !!r.web;
  if (r.cands?.length) showCands(r.cands);
  $('lookupMsg').textContent = r.web ? `Encontré ${r.cands.length} opciones. Elige la mejor tocando su foto y pulsa Guardar.` : `Encontrada (${r.source}, por ${r.how}): ${r.name || ''}. Si es el producto correcto, pulsa Guardar.`;
});

// ---- Buscar por código de barras
async function searchCode() {
  const f = form.elements, code = cleanCode(f.namedItem('barcode').value);
  const out = $('lookupMsg');
  f.namedItem('barcode').value = code;
  if (!validCode(code)) { out.textContent = 'Escribe un código de 6 a 14 números.'; return; }
  const have = products.find(p => p.barcode === code);
  if (have && have !== editing) { edit(have); out.textContent = 'Ese código ya existe: cargué el producto para que lo edites.'; return; }
  out.textContent = 'Buscando…';
  const r = await lookup(code);
  if (!r) { out.textContent = 'No lo encontré en internet. Escribe el nombre y sube una foto.'; return; }
  if (r.name && !f.namedItem('name').value.trim()) f.namedItem('name').value = r.name;
  setLookup(r.image);
  out.textContent = `Encontrado en ${r.source}${r.image ? ' (con foto)' : ' (sin foto)'}. Revisa y guarda.`;
}
$('lookupBtn').onclick = run(searchCode);
form.elements.namedItem('barcode').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run(searchCode)(); } });

// ---- Escáner con cámara
let stopScan = null;
const closeScan = () => { stopScan?.(); stopScan = null; if ($('scanner').open) $('scanner').close(); };
$('scanBtn').onclick = () => {
  if (!canScan) { $('lookupMsg').textContent = 'Este navegador no puede escanear. Escribe el código (en Chrome para Android sí funciona).'; return; }
  $('scanMsg').textContent = 'Apunta la cámara al código de barras.';
  $('scanner').showModal();
  stopScan = startScan($('video'), (code, err) => {
    if (code) { closeScan(); form.elements.namedItem('barcode').value = cleanCode(code); run(searchCode)(); }
    else $('scanMsg').textContent = err?.name === 'NotAllowedError' ? 'Permite el uso de la cámara en tu navegador.' : 'No se pudo abrir la cámara.';
  });
};
$('scanCancel').onclick = closeScan;
$('scanner').onclose = () => { stopScan?.(); stopScan = null; };

// ---- Guardar un producto
form.onsubmit = run(async e => {
  e.preventDefault();
  const f = form.elements, v = k => f.namedItem(k);
  const code = cleanCode(v('barcode').value);
  if (code && !validCode(code)) return say('El código de barras debe tener de 6 a 14 números.');
  const body = { name: v('name').value.trim(), category: v('category').value.trim(), description: v('description').value.trim(), price: Number(v('price').value), active: v('active').checked, barcode: code || null };
  const file = v('photo').files[0];
  if (file) {
    const name = `${crypto.randomUUID()}.${file.type.split('/')[1]}`;
    await call(`/storage/v1/object/productos/${name}`, { method: 'POST', raw: true, body: file, headers: { 'Content-Type': file.type } });
    body.image_url = `${window.CONFIG.url}/storage/v1/object/public/productos/${name}`;
  } else if (v('photourl').value.trim()) {
    const link = v('photourl').value.trim();
    if (!/^https:\/\//i.test(link)) return say('El enlace de la foto debe empezar por https://');
    body.image_url = await ownImage(link, call, proxy);
  } else if (lookupImage) {
    body.image_url = lookupWeb ? await copyImage(lookupImage, call, proxy) : await ownImage(lookupImage, call);
  }
  await call(`/rest/v1/products${editing ? `?id=eq.${editing.id}` : ''}`, { method: editing ? 'PATCH' : 'POST', body });
  form.reset();
  await load();
  say('Guardado.');
});

// ---- Carga masiva desde Excel
const bulk = t => { $('bulkMsg').textContent = t; };
function endImport() { pending = null; $('preview').replaceChildren(); $('importBtn').hidden = $('cancelImport').hidden = true; $('file').value = ''; }
$('cancelImport').onclick = () => { endImport(); bulk(''); };

$('file').onchange = run(async e => {
  const file = e.target.files[0];
  if (!file) return;
  endImport(); e.target.value = ''; bulk('Leyendo el archivo…');
  try {
    const items = buildItems(await readFile(file), products);
    if ($('doLookup').checked) await enrich(items, (d, t) => bulk(`Buscando por código de barras… ${d} de ${t}`));
    validate(items);
    pending = items;
    renderPreview($('preview'), items);
    const c = s => items.filter(i => i.state === s).length;
    bulk(`${items.length} filas: ${c('nuevo')} nuevas, ${c('actualiza')} por actualizar, ${c('error')} con problemas (esas no se importan).`);
    $('importBtn').hidden = $('cancelImport').hidden = false;
    $('importBtn').disabled = c('error') === items.length;
  } catch (err) { bulk(''); say(err.message); }
});

$('importBtn').onclick = run(async () => {
  if (!pending) return;
  $('importBtn').disabled = true;
  try {
    const r = await commit(pending, call, (d, t) => bulk(`Guardando… ${d} de ${t}`));
    endImport(); await load();
    bulk(`Listo: ${r.nuevos} nuevos, ${r.actualizados} actualizados${r.errores ? `, ${r.errores} omitidos` : ''}.`);
  } finally { $('importBtn').disabled = false; }
});
