// Una foto de varias piezas: se buscan sus bordes, el ordenador lee lo que pone en cada una y se confirma antes de meterlas.
import { X } from './words.js';
import { ask, dialog, esc, icon, oops, pickFile, shrink, tool } from './ui.js';
import { S, piece } from './app.js';
import { push } from './put.js';
import { decoder } from './scan.js';

const RATIO = { card: 63 / 88, book: 2 / 3, game: 5 / 7, square: 1, coin: 1, disc: 1 };

// ------------------------------------------------------------------ dónde está cada pieza
const median = (list) => { const a = Float32Array.from(list).sort(); return a[a.length >> 1] || 0; };

/** Cajas `[x, y, w, h]` de lo que destaca sobre el fondo. Lo que está pegado se parte por la forma que tiene una pieza. */
export function edges(canvas, ratio) {
  const k = Math.min(1, 420 / Math.max(canvas.width, canvas.height)), W = Math.max(8, Math.round(canvas.width * k)), H = Math.max(8, Math.round(canvas.height * k));
  const small = document.createElement('canvas'); small.width = W; small.height = H;
  const g = small.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(canvas, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data, n = W * H, rim = [[], [], []];
  const edge = Math.max(2, Math.round(Math.min(W, H) * 0.02));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < edge || y < edge || x >= W - edge || y >= H - edge) for (let c = 0; c < 3; c++) rim[c].push(px[(y * W + x) * 4 + c]);
  const back = rim.map(median), away = new Float32Array(n);
  for (let i = 0; i < n; i++) away[i] = Math.hypot(px[i * 4] - back[0], px[i * 4 + 1] - back[1], px[i * 4 + 2] - back[2]);
  const rimAway = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < edge || y < edge || x >= W - edge || y >= H - edge) rimAway.push(away[y * W + x]);
  rimAway.sort((a, b) => a - b);
  const noise = rimAway[Math.floor(rimAway.length * 0.8)];
  const hist = new Float64Array(256); for (const v of away) hist[Math.min(255, v | 0)]++;                 // el corte que mejor separa fondo y piezas
  let sum = 0, all = 0, wB = 0, sB = 0, best = 0, cut = 24;
  hist.forEach((v, i) => { sum += v * i; all += v; });
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB || wB === all) continue; sB += hist[i] * i; const d = wB * (all - wB) * (sB / wB - (sum - sB) / (all - wB)) ** 2; if (d > best) { best = d; cut = i; } }
  const limit = Math.max(noise * 1.35 + 6, Math.min(cut * 0.75, 60));
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  let mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = away[i] > limit ? 1 : 0;
  const grow = (src, want) => { const out = new Uint8Array(src); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (src[i] === want) { if (x) out[i - 1] = want; if (x < W - 1) out[i + 1] = want; if (y) out[i - W] = want; if (y < H - 1) out[i + W] = want; } } return out; };
  mask = grow(grow(mask, 1), 0);
  const outside = new Uint8Array(n), stack = [];                                                          // lo que no toca el borde de la foto es un hueco dentro de una pieza
  for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x); for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
  while (stack.length) { const i = stack.pop(); if (outside[i] || mask[i]) continue; outside[i] = 1; const x = i % W; if (x) stack.push(i - 1); if (x < W - 1) stack.push(i + 1); if (i >= W) stack.push(i - W); if (i < n - W) stack.push(i + W); }
  for (let i = 0; i < n; i++) mask[i] = outside[i] ? 0 : 1;
  mask = grow(grow(mask, 0), 1);
  const seen = new Uint8Array(n), boxes = [];
  for (let start = 0; start < n; start++) {
    if (!mask[start] || seen[start]) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0; const queue = [start]; seen[start] = 1;
    while (queue.length) { const i = queue.pop(), x = i % W, y = (i / W) | 0; area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < n && mask[j] && !seen[j]) { seen[j] = 1; queue.push(j); } }
    boxes.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  const big = boxes.filter((b) => b.area > n * 0.006 && b.area / (b.w * b.h) > 0.5 && Math.min(b.w, b.h) > Math.min(W, H) * 0.05), usual = median(big.map((b) => b.w * b.h));
  const out = [];
  for (const b of big) if (b.w * b.h > usual * 0.25) out.push(...split(b, ratio, lum, W));
  return order(out.map((b) => [b.x / k, b.y / k, b.w / k, b.h / k]));
}

/** Una mancha con forma de varias. Dos pistas: las casillas tienen la forma de una pieza, y los marcos se repiten a la misma distancia. */
function split(b, ratio, lum, W) {
  const off = (r) => Math.min(Math.abs(Math.log(r / ratio)), Math.abs(Math.log(r * ratio)) + 0.04);
  const profile = (down) => {                                       // cuánto cambia la imagen al cruzar cada columna, o cada fila
    const out = new Float32Array(down ? b.w : b.h), len = down ? b.h : b.w, step = down ? 1 : W;
    for (let i = 1; i < out.length - 1; i++) for (let j = 0; j < len; j++) { const at = down ? (b.y + j) * W + b.x + i : (b.y + i) * W + b.x + j; out[i] += Math.abs(lum[at + step] - lum[at - step]) / len; }
    return out;
  };
  const again = (p, count) => {                                     // cómo se parece el perfil a sí mismo una casilla más allá
    if (count === 1) return 1;
    let best = -1;
    for (let lag = Math.round(p.length / count) - 2; lag <= Math.round(p.length / count) + 2; lag++) {
      const n = p.length - lag; let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0;
      if (lag < 6 || n < 6) continue;
      for (let i = 0; i < n; i++) { ma += p[i] / n; mb += p[i + lag] / n; }
      for (let i = 0; i < n; i++) { const x = p[i] - ma, y = p[i + lag] - mb; ab += x * y; aa += x * x; bb += y * y; }
      best = Math.max(best, ab / Math.sqrt(aa * bb || 1));
    }
    return best;
  };
  const px = profile(true), py = profile(false), whole = off(b.w / b.h);
  let best = null;
  for (let c = 1; c <= 6; c++) for (let r = 1; r <= 6; r++) {
    const cost = off((b.w / c) / (b.h / r));
    if (c * r === 1 || cost > 0.16 || (cost > whole + 0.05 && whole < 0.12)) continue;
    const alike = Math.min(again(px, c), again(py, r)), enough = whole > 0.25 ? 0.42 : 0.55;
    if (alike >= enough && (!best || c * r > best.c * best.r)) best = { c, r };
  }
  if (!best) return [b];
  return Array.from({ length: best.c * best.r }, (_, i) => ({ x: b.x + (i % best.c) * (b.w / best.c), y: b.y + Math.floor(i / best.c) * (b.h / best.r), w: b.w / best.c, h: b.h / best.r }));
}
/** En el orden en que se leen: por filas, de izquierda a derecha. */
export function order(boxes) {
  const rest = [...boxes].sort((a, b) => a[1] + a[3] / 2 - (b[1] + b[3] / 2)), out = [];
  while (rest.length) { const first = rest[0], y = first[1] + first[3] / 2, row = rest.filter((b) => Math.abs(b[1] + b[3] / 2 - y) < first[3] * 0.45); out.push(...row.sort((a, b) => a[0] - b[0])); for (const b of row) rest.splice(rest.indexOf(b), 1); }
  return out;
}
const lattice = (W, H, c, r) => Array.from({ length: c * r }, (_, i) => [(i % c) * (W / c), Math.floor(i / c) * (H / r), W / c, H / r]);

// ------------------------------------------------------------------ la mesa de la foto
export async function photos(files) {
  const box = dialog(X.photoTitle, `<div class="foto"><div class="lienzo"><div class="soltar"><p>${X.dropPhoto}</p><div class="junto"><button type="button" class="h-btn h-btn-1" data-file>${X.choosePhoto}</button><button type="button" class="h-btn" data-shoot>${X.takePhoto}</button></div></div></div>
    <div class="leidas"><div class="h-herr"><select class="h-sel" name="how" aria-label="${X.grid}"><option value="auto">${X.auto}</option>${['2x2', '3x2', '3x3', '4x2', '4x3', '3x4', '4x4', '5x4'].map((g) => `<option value="${g}">${X.grid} ${g.replace('x', ' × ')}</option>`).join('')}</select><span class="h-crece"></span><button type="button" class="h-btn h-btn-0 h-btn-s" data-again disabled>${X.readAgain}</button></div>
      <p class="h-sub estado" role="status">${X.drawBox}</p><ol class="lineas"></ol><label class="h-dato"><span>${X.inOrder}</span><input class="h-campo" name="numbers" placeholder="${X.inOrderHint}" autocomplete="off"></label><div class="h-pie"><button type="button" class="h-btn" data-x>${X.cancel}</button><button type="button" class="h-btn h-btn-1" data-ok disabled>${X.toList(0)}</button></div></div></div>`, { wide: true });
  const $ = (q) => box.querySelector(q), queue = [...(files || [])];
  let shot = null, slots = [], turn = 0;
  const say = (t, bad = false) => { const s = $('.estado'); s.textContent = t; s.classList.toggle('h-error', bad); };

  async function load(file) {
    if (!file?.type?.startsWith('image/')) return;
    try { shot = (await shrink(file, 2400)).canvas; } catch { say(X.failed, true); return; }
    $('.lienzo').innerHTML = '<div class="hoja"></div>';
    $('.hoja').append(shot);
    $('[data-again]').disabled = false;
    cut();
  }
  function cut() {
    const how = $('[name=how]').value;
    let boxes = how === 'auto' ? edges(shot, RATIO[S.c.shape] || RATIO.card) : lattice(shot.width, shot.height, ...how.split('x').map(Number));
    if (!boxes.length) boxes = [[0, 0, shot.width, shot.height]];
    slots = boxes.map((b) => ({ box: b }));
    paint(); read();
  }
  async function read() {
    const mine = ++turn;
    say(X.reading);
    const codes = await decoder().then((d) => d(shot)).catch(() => []);
    const inside = (b, c) => { const x = c.box[0] + c.box[2] / 2, y = c.box[1] + c.box[3] / 2; return x >= b[0] && y >= b[1] && x <= b[0] + b[2] && y <= b[1] + b[3]; };
    for (const s of slots) s.codes = codes.filter((c) => inside(s.box, c)).map((c) => c.text);
    try {
      const r = await ask('/api/collecting/photo', { collection: S.c.id, series: S.series, image: shot.toDataURL('image/jpeg', 0.9), boxes: slots.map((s) => s.box), codes: slots.map((s) => s.codes) });
      if (mine !== turn || !box.open) return;
      r.slots.forEach((x, i) => { if (slots[i] && !slots[i].fixed) Object.assign(slots[i], { status: x.status, piece: x.piece?.id || '', choices: x.choices, text: x.text }); });
      say(r.read ? X.found_(slots.filter((s) => s.piece).length) : r.message, !r.read);
    } catch (e) { if (mine === turn) say(e.message, true); }
    paint();
  }
  const crop = (b, long = 900) => { const k = Math.min(1, long / Math.max(b[2], b[3])), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(b[2] * k)); c.height = Math.max(1, Math.round(b[3] * k)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(shot, b[0], b[1], b[2], b[3], 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', long < 200 ? 0.7 : 0.84); };
  const title = (id) => { const p = piece(id); return p ? [p.number, p.name, p.variant].filter(Boolean).join(' ') : ''; };
  function paint() {
    const sheet = $('.hoja');
    if (!sheet) return;
    for (const old of sheet.querySelectorAll('.marca')) old.remove();
    slots.forEach((s, i) => {
      const m = document.createElement('button'), [x, y, w, h] = s.box;
      m.type = 'button'; m.className = `marca ${s.piece ? (s.status === 'sure' || s.fixed ? 'sabe' : 'duda') : ''}`; m.dataset.i = i; m.textContent = i + 1; m.setAttribute('aria-label', `${i + 1} ${title(s.piece)}`);
      Object.assign(m.style, { left: `${(x / shot.width) * 100}%`, top: `${(y / shot.height) * 100}%`, width: `${(w / shot.width) * 100}%`, height: `${(h / shot.height) * 100}%` });
      sheet.append(m);
      s.thumb ||= crop(s.box, 120);
    });
    $('ol').innerHTML = slots.map((s, i) => {
      const p = piece(s.piece), more = (s.choices || []).filter((q) => q.id !== s.piece), old = s.fixed && p && !(s.choices || []).some((q) => q.id === s.piece);
      return `<li data-i="${i}" class="${s.piece ? '' : 'duda'}"><span class="orden">${i + 1}</span><img alt="" src="${s.thumb}"><div>${more.length || p ? `<select class="h-sel" data-pick="${i}" aria-label="${X.askWhich}">${p ? `<option value="${p.id}" selected>${esc(title(p.id))}</option>` : `<option value="" selected>${X.askWhich}</option>`}${more.map((q) => `<option value="${q.id}">${esc([q.number, q.name, q.variant].filter(Boolean).join(' '))}</option>`).join('')}<option value="?">${X.other}…</option></select>` : `<input class="h-campo" data-find="${i}" placeholder="${X.numberOrName}" aria-label="${X.askWhich}">`}
        <small>${p ? `${s.status === 'sure' || s.fixed ? '' : `<em>${X.check}</em> `}${p.copies.length ? X.already(p.copies.length) : p.other ? X.otherVersion : X.fillsSlot}` : s.codes?.length ? esc(s.codes[0]) : esc((s.text || '').split('\n').slice(0, 2).join(' ').slice(0, 60))}</small></div><button type="button" class="h-btn h-btn-0 h-btn-i h-btn-s" data-del="${i}" aria-label="${X.remove}">${icon('close')}</button></li>`;
    }).join('');
    const good = slots.filter((s) => s.piece || s.codes?.length).length;
    $('[data-ok]').textContent = X.toList(good); $('[data-ok]').disabled = !good;
  }
  const fix = (i, id) => { Object.assign(slots[i], { piece: id, fixed: !!id }); paint(); };
  $('[data-file]').onclick = async () => load(await pickFile('image/*'));
  $('[data-shoot]').onclick = async () => load(await pickFile('image/*', { capture: true }));
  $('[name=how]').onchange = () => { if (shot) cut(); };
  $('[data-again]').onclick = () => { for (const s of slots) s.fixed = false; read(); };
  $('ol').onclick = (e) => { const b = e.target.closest('[data-del]'); if (b) { slots.splice(Number(b.dataset.del), 1); paint(); } };
  $('ol').onchange = async (e) => {
    const { pick, find } = e.target.dataset;
    if (pick) { if (e.target.value === '?') { Object.assign(slots[pick], { piece: '', choices: [], fixed: false }); paint(); $(`[data-find="${pick}"]`)?.focus(); } else fix(Number(pick), e.target.value); }
    if (find && e.target.value.trim()) { const r = await tool('collection_add', { collection: S.c.id, text: e.target.value, series: S.series, preview: true }).catch(() => null), l = r?.lines[0]; if (l?.piece) fix(Number(find), l.piece.id); else if (l?.choices) { slots[find].choices = l.choices; paint(); } else say(X.nothing, true); }
  };
  $('[name=numbers]').onchange = async (e) => {                   // «12, 14, 20-27» en el orden de la foto
    try {
      const r = await tool('collection_add', { collection: S.c.id, text: e.target.value, series: S.series, preview: true }), ids = r.lines.flatMap((l) => Array(l.quantity).fill(l.piece?.id || ''));
      slots.forEach((s, i) => { if (ids[i]) Object.assign(s, { piece: ids[i], fixed: true }); });
      paint();
    } catch (err) { say(err.message, true); }
  };
  $('[data-ok]').onclick = () => {
    push(slots.filter((s) => s.piece || s.codes?.length).map((s) => ({ piece: s.piece || undefined, photo: crop(s.box), ...(s.codes?.length ? { code: s.codes[0] } : {}) })));
    if (queue.length) { slots = []; load(queue.shift()); } else box.close();
  };
  const sheet = $('.lienzo');
  let from = null;
  sheet.addEventListener('dragover', (e) => { e.preventDefault(); sheet.classList.add('encima'); });
  sheet.addEventListener('dragleave', () => sheet.classList.remove('encima'));
  sheet.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); sheet.classList.remove('encima'); queue.push(...[...e.dataTransfer.files].slice(1)); load(e.dataTransfer.files[0]); });
  const where = (e) => { const r = shot.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * shot.width, ((e.clientY - r.top) / r.height) * shot.height]; };
  sheet.addEventListener('pointerdown', (e) => {
    if (!shot || !e.target.closest('.hoja')) return;
    const m = e.target.closest('.marca');
    if (m) { $(`li[data-i="${m.dataset.i}"]`)?.scrollIntoView({ block: 'nearest' }); $(`li[data-i="${m.dataset.i}"] :is(select,input)`)?.focus(); return; }
    from = where(e); sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointerup', (e) => {
    if (!from) return;
    const to = where(e), b = [Math.max(0, Math.min(from[0], to[0])), Math.max(0, Math.min(from[1], to[1])), Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])];
    from = null;
    if (b[2] < shot.width * 0.03 || b[3] < shot.height * 0.03) return;
    slots = order([...slots.map((s) => s.box), b]).map((x) => slots.find((s) => s.box === x) || { box: x });
    paint(); read();
  });
  if (queue.length) load(queue.shift());
}
