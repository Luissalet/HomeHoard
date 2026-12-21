// El lector: la cámara en directo cuando el navegador la da (HTTPS), una foto cuando no, y el código a mano siempre.
// Lee QR y Data Matrix con el lector del propio navegador si sabe los dos, y si no con el que viaja con la app.
import { L } from './textos.js';
import { api, esc, icon } from './comun.js';

const FORMATS = ['QRCode', 'DataMatrix'];
let engine = null;
async function decoder() {
  if (engine) return engine;
  try {
    const known = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats() : [];
    if (known.includes('qr_code') && known.includes('data_matrix')) {
      const detector = new BarcodeDetector({ formats: ['qr_code', 'data_matrix'] });
      return (engine = async (canvas) => (await detector.detect(canvas)).map((c) => c.rawValue));
    }
  } catch { /* el de la app */ }
  await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/t/_/vendor/zxing/zxing_reader.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
  window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (path) => path.endsWith('.wasm') ? '/t/_/vendor/zxing/zxing_reader.wasm' : path } });
  return (engine = async (canvas) => {
    const image = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    return (await window.ZXingWASM.readBarcodes(image, { formats: FORMATS, tryHarder: true, tryInvert: true, maxNumberOfSymbols: 4 })).map((r) => r.text);
  });
}

/** El código de la casa dentro de lo que se ha leído, o '' si es de otra cosa. Las etiquetas antiguas pasan enteras. */
export function ours(text) {
  const t = String(text || '').trim();
  if (/^homehoard:\/{2,3}(item|container)\//.test(t)) return t;
  const m = /(?:^|\/)t\/([0-9a-z-]{5,7})\/?(?:[?#].*)?$/i.exec(t);
  const code = (m ? m[1] : t.length <= 8 ? t : '').replace(/[\s-]/g, '').toUpperCase();
  return /^[0-9A-Z]{5}$/.test(code) ? code : '';
}

/** Lo que se lee en una foto: entera, y ampliada por trozos si la etiqueta sale pequeña. */
export async function readPhoto(file) {
  const read = await decoder(), bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const [side, parts] of [[1600, 1], [1600, 2], [1600, 3]]) {
    const w = bitmap.width / parts, h = bitmap.height / parts, k = Math.min(parts > 1 ? 2 : 1, side / Math.max(w, h));
    for (let y = 0; y <= (parts - 1) * 2; y++) for (let x = 0; x <= (parts - 1) * 2; x++) {
      canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
      ctx.drawImage(bitmap, x * w / 2, y * h / 2, w, h, 0, 0, canvas.width, canvas.height);
      const found = await read(canvas);
      if (found.length) return found;
    }
  }
  return [];
}

export function openReader({ title, onCode, keep = false, onClose = null }) {
  const box = document.getElementById('reader');
  const live = window.isSecureContext && navigator.mediaDevices?.getUserMedia;
  box.hidden = false;
  document.body.classList.add('covered');
  box.innerHTML = `<header><h2>${esc(title)}</h2><button type="button" class="close" aria-label="${L.close}">${icon('close')}</button></header>
    <div class="camera" ${live ? '' : 'hidden'}><video playsinline muted></video><div class="frame"></div><button type="button" class="torch" hidden>${icon('light')}<span>${L.torch}</span></button></div>
    <div class="other"><p class="say" role="status">${live ? L.aim : L.noCamera}</p><ul class="read"></ul>
    <label class="button wide ${live ? '' : 'primary'}">${icon('camera')}<span>${L.takePhoto}</span><input type="file" accept="image/*" capture="environment" hidden></label>
    <form class="find"><input name="code" placeholder="${L.typeCode}" aria-label="${L.typeCode}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12"><button type="submit">${L.go}</button></form></div>`;
  const video = box.querySelector('video'), say = box.querySelector('.say'), list = box.querySelector('.read');
  let stream = null, open = true, busy = false, last = '', lastAt = 0;

  const close = () => {
    if (!open) return;
    open = false;
    stream?.getTracks().forEach((t) => t.stop());
    box.hidden = true; box.innerHTML = '';
    document.body.classList.remove('covered');
    removeEventListener('keydown', key);
    onClose?.();
  };
  const key = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', key);
  box.querySelector('.close').onclick = close;

  async function take(text) {
    const code = ours(text);
    if (!code) { say.textContent = L.notOurs; return; }
    if (busy || (code === last && Date.now() - lastAt < 2500)) return;
    busy = true; last = code; lastAt = Date.now();
    try {
      const done = await onCode(code.includes(':') ? (await api(`/api/t/read?text=${encodeURIComponent(code)}`)).code : code);
      navigator.vibrate?.(60);
      if (done === true || !keep) return close();
      if (done?.title) box.querySelector('h2').textContent = done.title;
      if (done?.line) {
        say.textContent = L.aim;
        const li = Object.assign(document.createElement('li'), { textContent: done.line });
        if (done.undo) {
          const b = Object.assign(document.createElement('button'), { type: 'button', textContent: L.undo });
          b.onclick = async () => { b.disabled = true; await done.undo(); li.remove(); if (last === code) last = ''; };
          li.append(b);
        }
        list.prepend(li);
      }
    } catch (e) {
      navigator.vibrate?.([40, 60, 40]);
      say.textContent = e.offline ? L.offline : e.message;
    } finally { busy = false; lastAt = Date.now(); }
  }

  box.querySelector('input[type=file]').onchange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    say.textContent = L.loading;
    const found = await readPhoto(file).catch(() => []);
    if (!open) return;
    if (!found.length) { say.textContent = L.notRead; return; }
    say.textContent = '';
    for (const text of found) { if (!open) break; await take(text); }
  };
  box.querySelector('form').onsubmit = (e) => { e.preventDefault(); e.stopPropagation(); const i = e.target.elements.code; last = ''; take(i.value); if (keep) i.value = ''; };

  if (live) (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!open) return stream.getTracks().forEach((t) => t.stop());
      video.srcObject = stream;
      await video.play();
      const track = stream.getVideoTracks()[0], can = track.getCapabilities?.() || {}, torch = box.querySelector('.torch');
      if (can.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      if (can.torch) { let on = false; torch.hidden = false; torch.onclick = () => { on = !on; torch.classList.toggle('on', on); track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); }; }
      const read = await decoder(), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
      let wide = false;
      while (open) {
        if (!busy && video.videoWidth) {                      // el centro ampliado y la imagen entera, por turnos
          const vw = video.videoWidth, vh = video.videoHeight, side = wide ? Math.max(vw, vh) : Math.min(vw, vh) * 0.62;
          const w = Math.min(vw, side), h = Math.min(vh, side), k = Math.min(1, 900 / Math.max(w, h));
          canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
          ctx.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
          wide = !wide;
          for (const text of await read(canvas)) if (open) await take(text);
        }
        await new Promise((r) => setTimeout(r, 90));
      }
    } catch {
      if (!open) return;
      box.querySelector('.camera').hidden = true;
      say.textContent = L.denied;
    }
  })();
  else box.querySelector('.button.wide').focus?.();
}
