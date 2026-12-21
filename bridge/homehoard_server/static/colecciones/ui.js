// Piezas pequeñas que comparten las pantallas de las colecciones.
import { esc } from '/t/_/comun.js';
import { X } from './words.js';
export { esc };

export async function ask(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw Object.assign(new Error(X.offline), { code: 'offline' }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || X.failed), { code: data.code, hint: data.hint });
  return data;
}
export const tool = (name, args = {}) => ask('/api/collecting/call', { tool: name, arguments: args });

const ICONS = {
  back: 'M10 3 5 8l5 5', close: 'm4 4 8 8m0-8-8 8', plus: 'M8 3v10M3 8h10', more: 'M3 8h.6M7.700 8h.6M12.400 8h.6', camera: 'M2.500 5.500h2.300L6 3.500h4l1.200 2h2.300v7h-11zM8 11a2.200 2.200 0 1 0 0-4.400A2.200 2.200 0 0 0 8 11',
  code: 'M2.500 3.500v9M5 3.500v9M7 3.500v9M9.500 3.500v9M11 3.500v9M13.500 3.500v9', search: 'M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9m3.200-1.300 3.300 3.300', eye: 'M1.500 8S4 3.800 8 3.800 14.500 8 14.500 8 12 12.200 8 12.200 1.500 8 1.500 8M8 9.700a1.700 1.700 0 1 0 0-3.400 1.700 1.700 0 0 0 0 3.400',
  phone: 'M5 1.800h6v12.400H5zM7.300 12.200h1.400', undo: 'M5.500 3 2.500 6l3 3M2.500 6h6.700a3.300 3.300 0 0 1 0 6.600H6', check: 'm3 8.500 3.200 3.200L13 4.800', menu: 'M2.500 4.500h11M2.500 8h11M2.500 11.500h11', book: 'M3 2.800h7.500a2 2 0 0 1 2 2v8.400H5a2 2 0 0 1-2-2zM3 11.200a2 2 0 0 1 2-2h7.500', swap: 'M4 5h8.500L10 2.500M12 11H3.500L6 13.500', trash: 'M3 4.500h10M6.500 4.500v-2h3v2M4.500 4.500l.6 9h5.800l.6-9',
  edit: 'M3 13l.6-2.700L10.800 3l2.200 2.200-7.300 7.200zM9.300 4.500l2.200 2.200', image: 'M2.500 3h11v10h-11zM2.500 11l3.200-3.200 2.300 2.300 2-2 3.500 3.500',
};
export const icon = (name) => `<svg class="h-ic" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

let timer = 0;
export function toast(text, { action = '', run = null, bad = false } = {}) {
  const box = document.getElementById('toasts');
  clearTimeout(timer);
  box.innerHTML = `<div class="h-toast h-suelto ${bad ? 'bad' : ''}"><span class="h-crece">${esc(text)}</span>${action ? `<button type="button" class="h-btn h-btn-0 h-btn-s">${esc(action)}</button>` : ''}</div>`;
  if (action) box.querySelector('button').onclick = async () => { box.innerHTML = ''; try { await run(); } catch (e) { toast(e.message, { bad: true }); } };
  timer = setTimeout(() => { box.innerHTML = ''; }, action ? 9000 : bad ? 7000 : 4000);
}
export const oops = (e) => toast([e.message, e.hint && e.code === 'unresolved' ? e.hint : ''].filter(Boolean).join(' '), { bad: true });

/** Un diálogo con el foco dentro, que lo devuelve al cerrarse. `wide` ocupa la ventana como un vistazo. */
export function dialog(title, body, { wide = false, onClose = null } = {}) {
  const before = document.activeElement, box = document.createElement('dialog');
  box.className = `h h-suelto ${wide ? 'ancho' : 'corto'}`;
  box.setAttribute('aria-label', title);
  box.innerHTML = `<div class="h-panel-cab"><span class="h-crece h-corta">${esc(title)}</span><button type="button" class="h-btn h-btn-0 h-btn-i" data-x aria-label="${X.close}">${icon('close')}</button></div>${body}`;
  document.body.append(box);
  box.addEventListener('close', () => { box.remove(); before?.focus?.(); onClose?.(); });
  box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('[data-x]')) box.close(); });
  box.showModal();
  return box;
}

/** Un menú junto al botón que lo abre: `[[texto, hacer, {danger, icon, off}], null (raya), …]`. */
export function menu(anchor, rows) {
  document.querySelector('.h-menu')?.remove();
  const box = document.createElement('div');
  box.className = 'h-menu h-suelto'; box.setAttribute('role', 'menu');
  box.innerHTML = rows.map((r, i) => r ? `<button type="button" class="h-fila ${r[2]?.danger ? 'h-btn-x' : ''}" role="menuitem" data-i="${i}" ${r[2]?.off ? 'disabled' : ''}><span class="h-crece">${esc(r[0])}</span>${r[2]?.after ? `<small>${esc(r[2].after)}</small>` : ''}</button>` : '<hr>').join('');
  (anchor.closest('dialog') || document.body).append(box);
  const at = anchor.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(at.right - w, innerWidth - w - 8))}px`;
  box.style.top = `${at.bottom + h + 8 > innerHeight ? Math.max(8, at.top - h - 4) : at.bottom + 4}px`;
  const items = [...box.querySelectorAll('button:not(:disabled)')];
  const close = (back = true) => { box.remove(); removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); if (back) anchor.focus(); };
  const out = (e) => { if (!box.contains(e.target)) close(false); };
  const key = (e) => {
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); } else if (e.key === 'Tab') close(false);
  };
  addEventListener('pointerdown', out, true); addEventListener('keydown', key, true);
  box.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { close(); rows[Number(b.dataset.i)][1](); } };
  items[0]?.focus();
}

/** Pregunta antes de borrar. */
export function confirm(title, text, verb) {
  return new Promise((resolve) => {
    let yes = false;
    const box = dialog(title, `<form class="cuerpo" method="dialog"><p>${esc(text)}</p><div class="h-pie"><button type="button" class="h-btn" data-x>${X.cancel}</button><button class="h-btn h-btn-x h-lleno">${esc(verb)}</button></div></form>`, { onClose: () => resolve(yes) });
    box.querySelector('form').onsubmit = () => { yes = true; };
  });
}

export function pickFile(accept, { capture = false, many = false } = {}) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, hidden: true, multiple: many });
    if (capture) input.setAttribute('capture', 'environment');
    input.id = 'file-input';
    input.onchange = () => { const files = [...(input.files || [])]; input.remove(); resolve(many ? files : files[0] || null); };
    input.oncancel = () => { input.remove(); resolve(many ? [] : null); };
    document.body.append(input);
    input.click();
  });
}

/** Una imagen reducida a lo que hace falta. */
export async function shrink(source, long = 1600, quality = 0.86) {
  const bitmap = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source;
  const k = Math.min(1, long / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * k); canvas.height = Math.round(bitmap.height * k);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, url: () => canvas.toDataURL('image/jpeg', quality) };
}
export const photoUrl = (name) => `/api/collecting/photo/${name}`;
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
addEventListener('pointermove', (e) => { const b = e.target.closest?.('.h-btn'); if (b) b.style.setProperty('--x', `${e.clientX - b.getBoundingClientRect().x}px`); }, { passive: true });
