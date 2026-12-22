const { url, key } = window.CONFIG;

export async function api(path, { method = 'GET', body, token, headers = {}, raw } = {}) {
  const h = { apikey: key, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body && !raw) h['Content-Type'] = 'application/json';
  const res = await fetch(url + path, { method, headers: h, body: raw ? body : body && JSON.stringify(body) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw Object.assign(new Error(data?.message || data?.msg || data?.error_description || `Error ${res.status}`), { status: res.status });
  return data;
}

export const cop = n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);

// Crea elementos sin innerHTML para que ningún dato de clientes se ejecute como código
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return node;
}
