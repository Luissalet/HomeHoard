// Lo que comparten la página del móvil y la que hace etiquetas.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw Object.assign(new Error('offline'), { offline: true }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { code: data.code, hint: data.hint });
  return data;
}
export const call = (tool, args = {}) => api('/api/t/call', { tool, arguments: args });

let timer = 0;
export function toast(text, { action = '', run = null, bad = false } = {}) {
  const box = document.getElementById('toast');
  clearTimeout(timer);
  box.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }));
  if (action) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: action });
    b.onclick = async () => { box.hidden = true; try { await run(); } catch (e) { toast(e.message, { bad: true }); } };
    box.append(b);
  }
  box.className = bad ? 'bad' : '';
  box.hidden = false;
  timer = setTimeout(() => { box.hidden = true; }, action ? 9000 : bad ? 7000 : 4000);
}

/** Una foto de la cámara o de la galería, reducida a lo que hace falta para reconocer la cosa. */
export function pickPhoto() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', capture: 'environment' });
    input.id = 'photo-input';
    input.hidden = true;
    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return resolve('');
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
      if (!bitmap) return resolve('');
      const k = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.86));
    };
    input.oncancel = () => { input.remove(); resolve(''); };
    document.body.append(input);
    input.click();
  });
}

const PATHS = {
  scan: 'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M4 12h16', broken: 'M13 3L6 13h5l-1 8 8-11h-5z', box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  drawer: 'M4 5h16v14H4zM4 12h16M10 8.5h4M10 15.5h4', pin: 'M12 21s-6-5.6-6-10.5a6 6 0 0112 0C18 15.4 12 21 12 21zM12 12.5a2 2 0 100-4 2 2 0 000 4z', check: 'M5 13l4 4L19 7', cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  print: 'M7 9V4h10v5M7 17H4v-7a1 1 0 011-1h14a1 1 0 011 1v7h-3M7 14h10v6H7z', cart: 'M3 4h2l2.5 11h10L20 7H6M9 20a1 1 0 100-2 1 1 0 000 2zM16 20a1 1 0 100-2 1 1 0 000 2z', paper: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5', book: 'M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4', back: 'M15 5l-7 7 7 7', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', star: 'M7 3h10v18l-5-4-5 4z', close: 'M6 6l12 12M18 6L6 18', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 100-6 3 3 0 000 6z',
  out: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6', in: 'M12 4v11M8 11l4 4 4-4M5 13v6h14v-6', light: 'M9 18h6M10 21h4M12 3a6 6 0 00-3.500 10.900V15h7v-1.100A6 6 0 0012 3z',
};
export const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name] || ''}"/></svg>`;
