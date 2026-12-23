import { api, cop, el } from './api.js';

const $ = id => document.getElementById(id);
const PAGE = 24;
const WA = window.CONFIG.whatsapp;
let products = [], byId = new Map(), category = 'Todo', query = '', sort = 'rec', shown = PAGE;
const actions = new Map();
let cart = {};
try { cart = JSON.parse(localStorage.getItem('cart')) || {}; } catch {}
const save = () => { try { localStorage.setItem('cart', JSON.stringify(cart)); } catch {} };

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Los nombres vienen en MAYÚSCULAS del inventario: se muestran como título
function nice(s) {
  const letters = s.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '');
  if (letters.length < 4 || letters.replace(/[^A-ZÁÉÍÓÚÑ]/g, '').length / letters.length < .7) return s;
  return s.toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\s+/g, ' ').trim();
}

let toastTimer;
function toast(t) {
  const n = $('toast'); n.textContent = t; n.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('show'), 2200);
}

function photo(p, cls) {
  const ph = () => el('div', { className: `${cls} ph`, textContent: (nice(p.name)[0] || 'M').toUpperCase() });
  if (!p.image_url) return ph();
  const img = el('img', { className: cls, src: p.image_url, alt: p._n, loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' });
  img.onerror = () => img.replaceWith(ph());
  return img;
}

// ---- Carrito
const items = () => products.filter(p => cart[p.id]).map(p => ({ ...p, qty: cart[p.id] }));

function add(id, n) {
  const before = cart[id] || 0;
  cart[id] = Math.max(0, Math.min(99, before + n));
  if (!cart[id]) delete cart[id];
  save(); renderCart(); renderAct(id);
  if (!before && cart[id]) toast('Agregado al carrito');
}

function stepper(id, onChange) {
  const n = cart[id] || 0;
  return [
    el('button', { type: 'button', className: 'ghost sq', textContent: '−', ariaLabel: 'Quitar uno', onclick: () => onChange(-1) }),
    el('b', { textContent: n }),
    el('button', { type: 'button', className: 'ghost sq', textContent: '+', ariaLabel: 'Agregar uno', onclick: () => onChange(1) })];
}

function renderAct(id) {
  const box = actions.get(id);
  if (!box) return;
  box.replaceChildren(...(cart[id]
    ? [el('div', { className: 'step' }, ...stepper(id, n => add(id, n)))]
    : [el('button', { type: 'button', textContent: 'Agregar', onclick: () => add(id, 1) })]));
}

function renderCart() {
  const list = items();
  const total = list.reduce((s, p) => s + p.price * p.qty, 0), n = list.reduce((s, p) => s + p.qty, 0);
  $('count').textContent = n; $('count').hidden = !n;
  $('total').textContent = cop(total);
  $('lines').replaceChildren(...(list.length ? list.map(p => el('div', { className: 'line item' },
    el('div', { className: 'thumbbox' }, photo(p, 'thumb')),
    el('div', { className: 'grow' }, el('b', { textContent: p._n }), el('p', { className: 'muted', textContent: `${cop(p.price)} c/u` })),
    el('div', { className: 'step' }, ...stepper(p.id, d => add(p.id, d))))) : [el('p', { className: 'muted', textContent: 'Tu carrito está vacío.' })]));
  $('send').disabled = !list.length;
  $('cartbar').hidden = !n;
  $('barCount').textContent = `Ver carrito (${n})`; $('barTotal').textContent = cop(total);
}

// ---- Catálogo
function visible() {
  const words = norm(query).split(' ').filter(Boolean);
  const cmp = {
    az: (a, b) => a._n.localeCompare(b._n, 'es'),
    pmenor: (a, b) => a.price - b.price,
    pmayor: (a, b) => b.price - a.price,
    rec: (a, b) => (!!b.image_url - !!a.image_url) || a._n.localeCompare(b._n, 'es'),
  }[sort];
  return products.filter(p => (category === 'Todo' || p.category === category) && words.every(w => p._s.includes(w))).sort(cmp);
}

function card(p) {
  const act = el('div', { className: 'act' });
  actions.set(p.id, act); renderAct(p.id);
  return el('article', { className: 'card' },
    el('a', { className: 'pimg', href: `#p-${p.id}`, ariaLabel: `Ver ${p._n}` }, photo(p, 'photo')),
    el('div', { className: 'info' },
      el('p', { className: 'cat', textContent: p.category }),
      el('h3', {}, el('a', { href: `#p-${p.id}`, textContent: p._n })),
      el('span', { className: 'price', textContent: cop(p.price) }), act));
}

function renderCats() {
  const counts = new Map();
  for (const p of products) counts.set(p.category, (counts.get(p.category) || 0) + 1);
  const cats = [['Todo', products.length], ...[...counts].sort((a, b) => b[1] - a[1])];
  $('cats').replaceChildren(...cats.map(([c, n]) => el('button', {
    type: 'button', className: c === category ? 'chip on' : 'chip', role: 'tab', ariaSelected: String(c === category),
    textContent: `${c} (${n})`, onclick: () => { category = c; render(true); renderCats(); } })));
}

function render(reset) {
  if (reset) shown = PAGE;
  const list = visible();
  actions.clear();
  $('products').replaceChildren(...list.slice(0, shown).map(card));
  $('more').hidden = list.length <= shown;
  $('more').textContent = `Ver más productos (${list.length - shown} restantes)`;
  $('resultCount').textContent = `${list.length} ${list.length === 1 ? 'producto' : 'productos'}`;
  $('status').textContent = list.length ? '' : 'No encontramos productos con esa búsqueda.';
}

$('more').onclick = () => { shown += PAGE; render(); };
$('sort').onchange = e => { sort = e.target.value; render(true); };
let timer;
$('q').oninput = e => {
  clearTimeout(timer);
  timer = setTimeout(() => { query = e.target.value; if (query && category !== 'Todo') { category = 'Todo'; renderCats(); } render(true); }, 150);
};
$('searchForm').onsubmit = e => { e.preventDefault(); $('q').blur(); document.getElementById('catalogo').scrollIntoView(); };

// ---- Detalle del producto
const dlg = $('detail');
let dQty = 1, dProduct = null;

function openDetail(p) {
  dProduct = p; dQty = 1;
  $('dImg').replaceChildren(photo(p, 'dphoto'));
  $('dCat').textContent = p.category; $('dName').textContent = p._n; $('dPrice').textContent = cop(p.price);
  $('dDesc').textContent = p.description || 'Pregúntanos por este producto y te contamos más.';
  $('dCode').textContent = p.barcode ? `Código: ${p.barcode}` : '';
  drawQty();
  const link = location.origin + location.pathname + `#p-${p.id}`;
  if (WA) { $('dWa').href = `https://wa.me/${WA}?text=${encodeURIComponent(`Hola Mundobelleza, quiero información de: ${p._n}\n${link}`)}`; $('dWa').hidden = false; }
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
function drawQty() {
  $('dStep').replaceChildren(...stepper(0, d => { dQty = Math.max(1, Math.min(99, dQty + d)); drawQty(); }));
  $('dStep').querySelector('b').textContent = dQty;
  $('dAdd').textContent = `Agregar · ${cop(dProduct.price * dQty)}`;
}
$('dAdd').onclick = () => { add(dProduct.id, dQty); dlg.close(); };
$('dClose').onclick = () => dlg.close();
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { if (/^#p-/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); });
$('dShare').onclick = async () => {
  const url = location.origin + location.pathname + `#p-${dProduct.id}`;
  try {
    if (navigator.share) await navigator.share({ title: dProduct._n, url });
    else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); }
  } catch { /* cancelado */ }
};
function route() {
  const m = /^#p-(\d+)$/.exec(location.hash);
  if (m && byId.has(+m[1])) openDetail(byId.get(+m[1]));
  else if (dlg.open) dlg.close();
}
window.addEventListener('hashchange', route);

// ---- Pedido
$('openCart').onclick = $('cartbar').onclick = () => { $('msg').textContent = ''; $('wa').hidden = true; $('cart').showModal(); };
$('closeCart').onclick = () => $('cart').close();
$('cart').addEventListener('click', e => { if (e.target === $('cart')) $('cart').close(); });

$('order').onsubmit = async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const list = items();
  $('send').disabled = true;
  try {
    await api('/rest/v1/orders', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: { ...data, items: list.map(p => ({ id: p.id, qty: p.qty })) } });
    const total = cop(list.reduce((s, p) => s + p.price * p.qty, 0));
    const text = `Hola Mundobelleza, soy ${data.customer_name}. Hice este pedido:\n${list.map(p => `• ${p.qty} x ${p._n}`).join('\n')}\nTotal: ${total}\nEnvío a: ${data.address}`;
    cart = {}; save(); renderCart(); products.forEach(p => renderAct(p.id)); e.target.reset();
    $('msg').textContent = '¡Pedido recibido! Te contactaremos pronto.';
    if (WA) { $('wa').href = `https://wa.me/${WA}?text=${encodeURIComponent(text)}`; $('wa').hidden = false; }
  } catch (err) {
    $('msg').textContent = 'No pudimos enviar el pedido: ' + err.message;
    $('send').disabled = false;
  }
};

// ---- Arranque
$('year').textContent = new Date().getFullYear();
if (WA) for (const id of ['heroWa', 'footWa']) { $(id).href = `https://wa.me/${WA}?text=${encodeURIComponent('Hola Mundobelleza')}`; $(id).hidden = false; }
$('products').replaceChildren(...Array.from({ length: 8 }, () => el('div', { className: 'card sk' }, el('div', { className: 'pimg' }), el('div', { className: 'info' }, el('p', { className: 'sk1' }), el('p', { className: 'sk2' })))));

try {
  for (let off = 0; ; off += 1000) {
    const page = await api(`/rest/v1/products?select=id,name,category,description,price,image_url,barcode&active=is.true&order=id&limit=1000&offset=${off}`);
    products.push(...page);
    if (page.length < 1000) break;
  }
  for (const p of products) { p._n = nice(p.name); p._s = norm(`${p.name} ${p.category} ${p.barcode || ''}`); byId.set(p.id, p); }
  for (const id of Object.keys(cart)) if (!byId.has(+id)) delete cart[id];
  renderCats(); render(); renderCart(); route();
  if (!products.length) $('status').textContent = 'Pronto tendremos productos.';
} catch {
  $('products').replaceChildren();
  $('status').textContent = 'No pudimos cargar los productos. Intenta de nuevo.';
}
