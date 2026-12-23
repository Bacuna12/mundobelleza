import { el } from './api.js';
import { findPhoto } from './barcode.js';
import { ownImage } from './import.js';

const $ = id => document.getElementById(id);
const ROUND = 30;
let found = [], stop = false, busy = false;

const loadSeen = () => { try { return new Set(JSON.parse(localStorage.getItem('fotosBuscadas')) || []); } catch { return new Set(); } };
const saveSeen = s => { try { localStorage.setItem('fotosBuscadas', JSON.stringify([...s])); } catch {} };
const msg = t => { $('photoMsg').textContent = t; };

export function setupPhotos({ call, getProducts, reload }) {
  const stats = () => {
    const seen = loadSeen(), sin = getProducts().filter(p => !p.image_url);
    $('photoStat').textContent = `${sin.length} productos sin foto` + (seen.size ? ` · ${sin.filter(p => seen.has(p.id)).length} ya buscados sin resultado` : '') + '.';
  };
  setupPhotos.refresh = stats;

  $('photoStart').onclick = async () => {
    if (busy) return;
    const seen = loadSeen();
    const todo = getProducts().filter(p => !p.image_url && !seen.has(p.id)).slice(0, ROUND);
    if (!todo.length) return msg('No quedan productos por buscar. Pulsa "Reiniciar" para intentarlo de nuevo con los que no se encontraron.');
    busy = true; stop = false; found = [];
    $('photoStart').disabled = true; $('photoStop').hidden = false; $('photoApply').hidden = $('photoClear').hidden = true;
    $('photoList').replaceChildren();
    const byName = $('byName').checked;
    let done = 0, next = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < todo.length && !stop) {
        const p = todo[next++];
        const r = await findPhoto(p, { byName });
        seen.add(p.id);
        if (r) found.push({ p, r, on: r.how === 'código de barras' || r.score >= 0.75 });
        msg(`Buscando… ${++done} de ${todo.length} · encontradas ${found.length}`);
      }
    }));
    saveSeen(seen); busy = false;
    $('photoStart').disabled = false; $('photoStop').hidden = true;
    msg(`Listo: ${found.length} de ${done} con foto.${found.length ? ' Revisa y desmarca las que no sean el producto.' : ''}`);
    render(); stats();
  };

  $('photoStop').onclick = () => { stop = true; msg('Deteniendo…'); };
  $('photoClear').onclick = () => { found = []; render(); msg(''); };
  $('photoReset').onclick = () => { saveSeen(new Set()); stats(); msg('Listo: volverá a buscar todos los que no tienen foto.'); };

  $('photoApply').onclick = async () => {
    const chosen = found.filter(f => f.on);
    if (!chosen.length) return msg('No hay fotos marcadas.');
    $('photoApply').disabled = true;
    let n = 0;
    try {
      for (const f of chosen) {
        const url = await ownImage(f.r.image, call);
        await call(`/rest/v1/products?id=eq.${f.p.id}`, { method: 'PATCH', body: { image_url: url } });
        msg(`Guardando fotos… ${++n} de ${chosen.length}`);
      }
      found = []; render(); await reload(); msg(`Listo: ${n} fotos guardadas.`);
    } catch (e) { msg('Se guardaron ' + n + ' fotos y luego falló: ' + e.message); }
    finally { $('photoApply').disabled = false; }
  };

  function render() {
    $('photoList').replaceChildren(...found.map(f => {
      const box = el('input', { type: 'checkbox', checked: f.on, ariaLabel: 'Usar esta foto', onchange: () => { f.on = box.checked; } });
      return el('label', { className: 'line item check' }, box,
        el('img', { className: 'thumb', src: f.r.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }),
        el('div', { className: 'grow' },
          el('b', { textContent: f.p.name }),
          el('p', { className: 'muted', textContent: `Encontrado: ${f.r.name || '(sin nombre)'}` }),
          el('p', { className: 'muted', textContent: `${f.r.source} · por ${f.r.how}${f.r.how === 'nombre' ? ` · coincidencia ${Math.round(f.r.score * 100)}%` : ''}` })));
    }));
    $('photoApply').hidden = $('photoClear').hidden = !found.length;
  }
  stats();
}
