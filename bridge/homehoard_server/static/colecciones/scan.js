// El lector de códigos de barras: en directo si el navegador deja, de una foto si no, y a mano o con un lector de mano siempre.
import { X } from './words.js';
import { dialog, esc, icon, pickFile, shrink } from './ui.js';

const FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'ISBN'];
let engine = null;
/** `[{text, box: [x, y, w, h]}]` de un lienzo. */
export async function decoder() {
  if (engine) return engine;
  const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];
  try {
    const known = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats() : [];
    if (known.includes('ean_13')) {
      const d = new BarcodeDetector({ formats: wanted.filter((f) => known.includes(f)) });
      return (engine = async (canvas) => (await d.detect(canvas)).map((c) => ({ text: c.rawValue, box: [c.boundingBox.x, c.boundingBox.y, c.boundingBox.width, c.boundingBox.height] })));
    }
  } catch { /* el que viaja con la app */ }
  if (!window.ZXingWASM) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/t/_/vendor/zxing/zxing_reader.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
  window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (path) => path.endsWith('.wasm') ? '/t/_/vendor/zxing/zxing_reader.wasm' : path } });
  const run = async (canvas, formats) => window.ZXingWASM.readBarcodes(canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height), { formats, tryHarder: true, maxNumberOfSymbols: 40 });
  return (engine = async (canvas) => {
    let found;
    try { found = await run(canvas, FORMATS.slice(0, 5)); } catch { found = await run(canvas, ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128']); }      // los nombres cambian entre versiones del lector
    return found.map((r) => { const q = r.position, xs = [q.topLeft.x, q.topRight.x, q.bottomLeft.x, q.bottomRight.x], ys = [q.topLeft.y, q.topRight.y, q.bottomLeft.y, q.bottomRight.y]; return { text: r.text, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)] }; });
  });
}

/** `onCode(código)` devuelve lo que se dice de él: `{title, note, good}`. Con `once` se cierra al primero. */
export function scan({ onCode, once = false }) {
  const live = !!navigator.mediaDevices?.getUserMedia;
  let on = true, stream = null, last = '', lastAt = 0, busy = false, count = 0;
  const box = dialog(X.scanTitle, `<div class="lector"><div class="visor" ${live ? '' : 'hidden'}><video playsinline muted></video><i></i></div><p class="h-sub" role="status">${live ? X.aim : X.noCamera}</p><ul class="lineas"></ul>
    <form class="junto"><input class="h-campo" name="code" inputmode="numeric" placeholder="${X.typeCode}" aria-label="${X.typeCode}"><button class="h-btn">${X.add}</button><button type="button" class="h-btn h-btn-i" data-photo aria-label="${X.takePhoto}">${icon('camera')}</button></form></div>`, { onClose: () => { on = false; stream?.getTracks().forEach((t) => t.stop()); } });
  const video = box.querySelector('video'), say = box.querySelector('[role=status]'), list = box.querySelector('ul');
  const take = async (code) => {
    code = String(code).replace(/[\s-]/g, '');
    if (!code || busy || (code === last && Date.now() - lastAt < 1800)) return;
    busy = true; last = code; lastAt = Date.now();
    try {
      const r = await onCode(code);
      navigator.vibrate?.(50);
      if (once) { box.close(); return; }
      count += 1; say.textContent = X.scanned(count);
      list.insertAdjacentHTML('afterbegin', `<li><div><b>${esc(r?.title || code)}</b><small>${esc(r?.note || '')}</small></div>${r?.good ? icon('check') : ''}</li>`);
    } catch (e) { say.textContent = e.message; } finally { busy = false; lastAt = Date.now(); }
  };
  box.querySelector('form').onsubmit = (e) => { e.preventDefault(); const i = e.target.elements.code; last = ''; take(i.value); i.value = ''; };
  box.querySelector('[data-photo]').onclick = async () => {
    const file = await pickFile('image/*', { capture: true });
    if (!file) return;
    say.textContent = X.loading;
    const found = await (await decoder())((await shrink(file, 2200)).canvas).catch(() => []);
    if (!found.length) say.textContent = X.notRead;
    for (const f of found) await take(f.text);
  };
  if (live) (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (!on) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream; await video.play();
      stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      const read = await decoder(), canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
      while (on) {
        if (!busy && video.videoWidth) {
          const k = Math.min(1, 1280 / video.videoWidth), h = video.videoHeight * 0.6;
          canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(h * k);
          g.drawImage(video, 0, (video.videoHeight - h) / 2, video.videoWidth, h, 0, 0, canvas.width, canvas.height);
          for (const f of await read(canvas).catch(() => [])) if (on) await take(f.text);
        }
        await new Promise((r) => setTimeout(r, 100));
      }
    } catch { if (on) { box.querySelector('.visor').hidden = true; say.textContent = X.noCamera; } }
  })();
  if (!live || !matchMedia('(pointer:coarse)').matches) box.querySelector('[name=code]').focus();
}
