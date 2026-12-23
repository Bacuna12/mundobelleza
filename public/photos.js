import { el } from './api.js';
import { findPhoto } from './barcode.js';
import { copyImage } from './import.js';

const $ = id => document.getElementById(id);
const ROUND = 40;
let found = [], stop = false, busy = false, noKey = false;

const loadSeen = () => { try { return new Set(JSON.parse(localStorage.getItem('fotosBuscadas')) || []); } catch { return new Set(); } };
const saveSeen = s => { try { localStorage.setItem('fotosBuscadas', JSON.stringify([...s])); } catch {} };
const msg = t => { $('photoMsg').textContent = t; };
const ERR = { sin_clave: 'Falta activar la búsqueda en internet (ver pasos arriba).', clave_invalida: 'La clave de búsqueda no es válida. Revísala en Cloudflare.', sin_creditos: 'Se acabaron las búsquedas gratis del servicio.' };

export function setupPhotos({ call, getProducts, reload, web, proxy, estado }) {
  const stats = () => {
    const seen = loadSeen(), sin = getProducts().filter(p => !p.image_url);
    $('photoStat').textContent = `${sin.length} productos sin foto` + (seen.size ? ` · ${sin.filter(p => seen.has(p.id)).length} ya buscados sin resultado` : '') + '.';
  };
  setupPhotos.refresh = stats;
  setupPhotos.checkStatus = async () => {
    const on = await estado();
    noKey = !on;
    $('webState').textContent = on ? '✓ Búsqueda en internet activa' : 'Búsqueda en internet sin activar: solo se usará la base abierta (pocos productos colombianos).';
    $('webState').className = on ? 'badge nuevo' : 'badge actualiza';
    $('webSetup').hidden = on;
  };

  const searchWeb = async q => {
    try { return await web(q); }
    catch (e) { if (e.code && ERR[e.code]) { msg(ERR[e.code]); if (e.code === 'sin_clave') $('webSetup').hidden = false; } throw e; }
  };

  $('photoStart').onclick = async () => {
    if (busy) return;
    const seen = loadSeen();
    const todo = getProducts().filter(p => !p.image_url && !seen.has(p.id)).slice(0, ROUND);
    if (!todo.length) return msg('No quedan productos por buscar. Pulsa "Reiniciar" para intentarlo de nuevo con los que no se encontraron.');
    busy = true; stop = false; found = []; let fatal = null;
    $('photoStart').disabled = true; $('photoStop').hidden = false; $('photoApply').hidden = $('photoClear').hidden = true;
    $('photoList').replaceChildren();
    const byName = $('byName').checked;
    let done = 0, next = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < todo.length && !stop) {
        const p = todo[next++];
        try {
          const r = await findPhoto(p, { byName, web: noKey ? null : searchWeb });
          seen.add(p.id);
          if (r) found.push({ p, r, i: 0, on: r.how === 'código de barras' || r.score >= 0.6 });
        } catch (e) { if (e.code === 'clave_invalida' || e.code === 'sin_creditos') { fatal = e; stop = true; } else seen.add(p.id); }
        msg(`Buscando… ${++done} de ${todo.length} · encontradas ${found.length}`);
      }
    }));
    saveSeen(seen); busy = false;
    $('photoStart').disabled = false; $('photoStop').hidden = true;
    msg(fatal ? ERR[fatal.code] : `Listo: ${found.length} de ${done} con foto.${found.length ? ' Revisa: desmarca las que no sean el producto o toca "Otra foto".' : ''}`);
    render(); stats();
  };

  $('photoStop').onclick = () => { stop = true; msg('Deteniendo…'); };
  $('photoClear').onclick = () => { found = []; render(); msg(''); };
  $('photoReset').onclick = () => { saveSeen(new Set()); stats(); msg('Listo: volverá a buscar todos los que no tienen foto.'); };

  $('photoApply').onclick = async () => {
    const chosen = found.filter(f => f.on);
    if (!chosen.length) return msg('No hay fotos marcadas.');
    $('photoApply').disabled = true;
    let ok = 0, fail = [];
    try {
      for (const f of chosen) {
        // Si una foto no se puede descargar, prueba con las alternativas
        const options = f.r.cands?.length ? [f.r.cands[f.i], ...f.r.cands.filter((_, k) => k !== f.i)].slice(0, 3).map(c => c.url) : [f.r.image];
        let saved = null;
        for (const u of options) { try { saved = await copyImage(u, call, proxy); break; } catch { /* siguiente */ } }
        if (!saved) { fail.push(f.p.name); continue; }
        await call(`/rest/v1/products?id=eq.${f.p.id}`, { method: 'PATCH', body: { image_url: saved } });
        msg(`Guardando fotos… ${++ok} de ${chosen.length}`);
      }
      found = found.filter(f => !f.on || fail.includes(f.p.name)); render(); await reload();
      msg(`Listo: ${ok} fotos guardadas.${fail.length ? ` No se pudieron descargar ${fail.length} (siguen en la lista).` : ''}`);
    } catch (e) { msg(`Se guardaron ${ok} fotos y luego falló: ${e.message}`); }
    finally { $('photoApply').disabled = false; }
  };

  function render() {
    $('photoList').replaceChildren(...found.map(f => {
      const box = el('input', { type: 'checkbox', checked: f.on, ariaLabel: 'Usar esta foto', onchange: () => { f.on = box.checked; } });
      const c = f.r.cands?.length ? f.r.cands[f.i] : null;
      const info = f.r.how === 'búsqueda en internet'
        ? `${c.domain || c.source} · coincidencia ${Math.round(c.score * 100)}% · opción ${f.i + 1} de ${f.r.cands.length}`
        : `${f.r.source} · por ${f.r.how}${f.r.how === 'nombre' ? ` · coincidencia ${Math.round(f.r.score * 100)}%` : ''}`;
      const other = f.r.cands?.length > 1 ? el('button', { type: 'button', className: 'ghost sm', textContent: 'Otra foto', onclick: e => {
        e.preventDefault(); f.i = (f.i + 1) % f.r.cands.length; f.r = { ...f.r, image: f.r.cands[f.i].url, name: f.r.cands[f.i].title }; render();
      } }) : null;
      return el('label', { className: 'line item check' }, box,
        el('img', { className: 'thumb', src: c?.thumb || f.r.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }),
        el('div', { className: 'grow' },
          el('b', { textContent: f.p.name }),
          el('p', { className: 'muted', textContent: `Encontrado: ${f.r.name || '(sin título)'}` }),
          el('p', { className: 'muted', textContent: info }), other));
    }));
    $('photoApply').hidden = $('photoClear').hidden = !found.length;
  }
  stats();
}
