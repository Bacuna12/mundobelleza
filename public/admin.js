import { api, cop, el } from './api.js';

const $ = id => document.getElementById(id);
const form = $('product');
let token, editing = null;

const say = t => { $('msg').textContent = t; };
const call = (path, opts = {}) => api(path, { ...opts, token });
const run = fn => async (...a) => {
  try { say(''); await fn(...a); }
  catch (err) { say(err.status === 401 ? 'Tu sesión venció. Recarga la página y entra de nuevo.' : err.message); }
};

$('login').onsubmit = run(async e => {
  e.preventDefault();
  const s = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
  if (s.user.app_metadata?.role !== 'admin') return say('Esta cuenta no tiene permiso de administrador.');
  token = s.access_token;
  e.target.reset();
  $('login').hidden = true; $('panel').hidden = false; $('logout').hidden = false;
  await load();
});

$('logout').onclick = async () => { try { await call('/auth/v1/logout', { method: 'POST' }); } catch {} location.reload(); };

async function load() {
  const [products, orders] = await Promise.all([
    call('/rest/v1/products?select=*&order=created_at.desc,id'),
    call('/rest/v1/orders?select=*&order=created_at.desc&limit=100')]);

  $('list').replaceChildren(...products.map(p => el('div', { className: 'line' },
    el('span', { textContent: `${p.name} · ${cop(p.price)}${p.active ? '' : ' (oculto)'}` }),
    el('span', { className: 'row' },
      el('button', { className: 'ghost', textContent: 'Editar', onclick: () => edit(p) }),
      el('button', { className: 'ghost', textContent: 'Borrar', onclick: run(async () => {
        if (!confirm(`¿Borrar "${p.name}"?`)) return;
        await call(`/rest/v1/products?id=eq.${p.id}`, { method: 'DELETE' });
        await load();
      }) })))));

  $('orders').replaceChildren(...(orders.length ? orders.map(o => {
    const select = el('select', { ariaLabel: 'Estado del pedido' }, ...['nuevo', 'confirmado', 'enviado', 'entregado', 'cancelado'].map(s => el('option', { textContent: s, selected: s === o.status })));
    select.onchange = run(() => call(`/rest/v1/orders?id=eq.${o.id}`, { method: 'PATCH', body: { status: select.value } }));
    return el('div', { className: 'line' },
      el('div', {},
        el('b', { textContent: `#${o.id} · ${o.customer_name} · ${cop(o.total)}` }),
        el('p', { className: 'muted', textContent: `${o.phone} · ${o.address}` }),
        el('p', { className: 'muted', textContent: o.items.map(i => `${i.qty} x ${i.name}`).join(', ') }),
        el('p', { className: 'muted', textContent: new Date(o.created_at).toLocaleString('es-CO') })),
      el('div', {}, select));
  }) : [el('p', { className: 'muted', textContent: 'Aún no hay pedidos.' })]));
}

function edit(p) {
  editing = p;
  for (const f of ['name', 'category', 'description', 'price']) form.elements[f].value = p[f];
  form.elements.active.checked = p.active;
  $('formTitle').textContent = 'Editar producto';
  form.scrollIntoView();
}

form.onreset = () => { editing = null; $('formTitle').textContent = 'Nuevo producto'; };

form.onsubmit = run(async e => {
  e.preventDefault();
  const f = form.elements;
  const body = { name: f.name.value.trim(), category: f.category.value.trim(), description: f.description.value.trim(), price: Number(f.price.value), active: f.active.checked };
  const file = f.photo.files[0];
  if (file) {
    const name = `${crypto.randomUUID()}.${file.type.split('/')[1]}`;
    await call(`/storage/v1/object/productos/${name}`, { method: 'POST', raw: true, body: file, headers: { 'Content-Type': file.type } });
    body.image_url = `${window.CONFIG.url}/storage/v1/object/public/productos/${name}`;
  }
  // "form.name" sería el nombre del formulario, por eso se usa form.elements
  await call(`/rest/v1/products${editing ? `?id=eq.${editing.id}` : ''}`, { method: editing ? 'PATCH' : 'POST', body });
  form.reset();
  await load();
  say('Guardado.');
});
