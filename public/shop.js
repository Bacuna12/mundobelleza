import { api, cop, el } from './api.js';

const $ = id => document.getElementById(id);
let products = [], category = 'Todo';
let cart = {};
try { cart = JSON.parse(localStorage.getItem('cart')) || {}; } catch {}

const save = () => { try { localStorage.setItem('cart', JSON.stringify(cart)); } catch {} };
const items = () => products.filter(p => cart[p.id]).map(p => ({ ...p, qty: cart[p.id] }));

function add(id, n) {
  cart[id] = Math.min(99, (cart[id] || 0) + n);
  if (cart[id] <= 0) delete cart[id];
  save(); renderCart();
}

function renderProducts() {
  const cats = ['Todo', ...new Set(products.map(p => p.category))];
  $('cats').replaceChildren(...cats.map(c => el('button', { textContent: c, className: c === category ? '' : 'ghost', onclick: () => { category = c; renderProducts(); } })));
  $('products').replaceChildren(...products.filter(p => category === 'Todo' || p.category === category).map(p =>
    el('article', { className: 'card' },
      p.image_url ? el('img', { className: 'photo', src: p.image_url, alt: p.name, loading: 'lazy' }) : el('div', { className: 'photo', textContent: p.name[0] }),
      el('div', { className: 'info' },
        el('p', { className: 'muted', textContent: p.category }),
        el('h3', { textContent: p.name }),
        el('p', { className: 'muted desc', textContent: p.description }),
        el('span', { className: 'price', textContent: cop(p.price) }),
        el('button', { textContent: 'Agregar al carrito', onclick: () => add(p.id, 1) })))));
}

function renderCart() {
  const list = items();
  $('count').textContent = list.reduce((s, p) => s + p.qty, 0);
  $('total').textContent = cop(list.reduce((s, p) => s + p.price * p.qty, 0));
  $('lines').replaceChildren(...(list.length ? list.map(p => el('div', { className: 'line' },
    el('span', { textContent: `${p.name} · ${cop(p.price)}` }),
    el('span', { className: 'row' },
      el('button', { type: 'button', className: 'ghost', textContent: '−', ariaLabel: 'Quitar uno', onclick: () => add(p.id, -1) }),
      el('b', { textContent: p.qty }),
      el('button', { type: 'button', className: 'ghost', textContent: '+', ariaLabel: 'Agregar uno', onclick: () => add(p.id, 1) })))) : [el('p', { className: 'muted', textContent: 'Tu carrito está vacío.' })]));
  $('send').disabled = !list.length;
  const n = list.reduce((s, p) => s + p.qty, 0);
  $('cartbar').hidden = !n;
  $('barCount').textContent = `Ver carrito (${n})`;
  $('barTotal').textContent = $('total').textContent;
}

$('openCart').onclick = $('cartbar').onclick = () => { $('msg').textContent = ''; $('wa').hidden = true; $('cart').showModal(); };
$('closeCart').onclick = () => $('cart').close();

$('order').onsubmit = async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const list = items();
  $('send').disabled = true;
  try {
    await api('/rest/v1/orders', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: { ...data, items: list.map(p => ({ id: p.id, qty: p.qty })) } });
    const total = cop(list.reduce((s, p) => s + p.price * p.qty, 0));
    const text = `Hola Mundobelleza, soy ${data.customer_name}. Hice este pedido:\n${list.map(p => `• ${p.qty} x ${p.name}`).join('\n')}\nTotal: ${total}\nEnvío a: ${data.address}`;
    cart = {}; save(); renderCart(); e.target.reset();
    $('msg').textContent = '¡Pedido recibido! Te contactaremos pronto.';
    if (window.CONFIG.whatsapp) { $('wa').href = `https://wa.me/${window.CONFIG.whatsapp}?text=${encodeURIComponent(text)}`; $('wa').hidden = false; }
  } catch (err) {
    $('msg').textContent = 'No pudimos enviar el pedido: ' + err.message;
    $('send').disabled = false;
  }
};

try {
  products = await api('/rest/v1/products?select=*&active=is.true&order=created_at.desc,id');
  $('status').textContent = products.length ? '' : 'Pronto tendremos productos.';
  renderProducts(); renderCart();
} catch {
  $('status').textContent = 'No pudimos cargar los productos. Intenta de nuevo.';
}
