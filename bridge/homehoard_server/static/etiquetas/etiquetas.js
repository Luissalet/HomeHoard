// La página que hace etiquetas: se elige qué, dónde se imprime (papel o plástico) y se ve antes de gastar nada.
import { lang, pick, day } from './textos.js';
import { esc, api, toast, icon } from './comun.js';

const X = pick({
  es: {
    title: 'Etiquetas', back: 'Volver a la casa', find: 'Buscar', allRooms: 'Toda la casa', fresh: 'Sin imprimir', all: 'Todo', none: 'Nada', chosen: (n) => n === 1 ? '1 etiqueta' : `${n} etiquetas`, blanks: 'Etiquetas sin estrenar', blanksHelp: 'Se pegan primero; al leerlas, el móvil pregunta qué son.',
    paper: 'Papel', plastic: 'Impresora 3D', sheet: 'Hoja', perSheet: (n) => `${n} por hoja`, roll: 'rollo', custom: 'Otra medida', start: 'Primer hueco', copies: 'Copias', symbol: 'Código', auto: 'El que quepa', qr: 'QR', datamatrix: 'Data Matrix con enlace', short: 'Solo el código, muy pequeño', outline: 'Dibujar el borde para recortar', nudge: 'Corregir la impresora', right: 'Derecha (mm)', down: 'Abajo (mm)',
    makePdf: 'Crear PDF', pdfReady: 'PDF listo. Imprímelo al 100 %.', open: 'Abrir', next: (n) => `La hoja sigue en el hueco ${n}`, page: (a, b) => `Hoja ${a} de ${b}`, pickSome: 'Marca lo que quieres etiquetar.', small: 'En las etiquetas pequeñas solo cabe el código: las abre el lector de HomeHoard, no la cámara del móvil.', w: 'Ancho (mm)', h: 'Alto (mm)', cols: 'Columnas', rows: 'Filas', gapx: 'Hueco horizontal', gapy: 'Hueco vertical',
    style: 'Acabado', relief: 'Relieve, segundo color por capa', inlay: 'Dos colores a ras', engraved: 'Hundido, base de otro color', mount: 'Sujeción', mnone: 'Ninguna', hole: 'Agujero', tape: 'Hueco para adhesivo', size: 'Tamaño', autosize: 'El justo', text: 'Con el nombre al lado', base: 'Base', code: 'Código', bedx: 'Cama, ancho (mm)', bedy: 'Cama, fondo (mm)', make3d: 'Crear en Vulcan', plate: (i, n) => `Placa ${i} · ${n}`, seeIn: 'Ver en Vulcan', slicer: 'Abrir en el laminador', opened: 'Abierto en el laminador', made: 'Guardadas en Vulcan', working: 'Haciendo las etiquetas…',
    phone: 'Acceso desde el móvil', phoneOn: { private: 'red privada', home: 'red de casa', fixed: 'dirección fijada' }, phoneOff: 'sin elegir', privateTitle: 'Red privada de tus dispositivos', privateText: 'Funciona en casa y fuera, y la página puede usar la cámara. El móvil necesita Tailscale.', homeTitle: 'Red de casa', homeText: 'Solo las páginas de las etiquetas, y solo dentro de casa. Puede que el cortafuegos pida permiso la primera vez.', on: 'Activar', off: 'Desactivar', missing: 'Tailscale no está instalado en este ordenador.', stopped: 'Tailscale está instalado, pero no conectado.', enable: 'Falta activar HTTPS en tu red', publicWarn: 'Esa dirección está abierta a internet, así que no se usa en las etiquetas.', tryIt: 'Pruébalo: léelo con el móvil', printedWith: 'Dirección de las etiquetas', autoAddress: 'La mejor de las activas', lost: (u) => `Hay etiquetas impresas con ${u}, que ahora no lleva aquí.`, close: 'Cerrar', needPhone: 'Elige primero cómo llega el móvil hasta aquí.', printed: (d) => `impresa ${d}`, room: 'habitación', container: 'mueble',
  },
  en: {
    title: 'Labels', back: 'Back to the home', find: 'Search', allRooms: 'The whole home', fresh: 'Not printed', all: 'All', none: 'None', chosen: (n) => n === 1 ? '1 label' : `${n} labels`, blanks: 'Unused labels', blanksHelp: 'Stick them first; when you scan one, the phone asks what it is.',
    paper: 'Paper', plastic: '3D printer', sheet: 'Sheet', perSheet: (n) => `${n} per sheet`, roll: 'roll', custom: 'Another size', start: 'First slot', copies: 'Copies', symbol: 'Code', auto: 'Whichever fits', qr: 'QR', datamatrix: 'Data Matrix with link', short: 'Only the code, very small', outline: 'Draw the edge for cutting', nudge: 'Correct the printer', right: 'Right (mm)', down: 'Down (mm)',
    makePdf: 'Create PDF', pdfReady: 'PDF ready. Print it at 100%.', open: 'Open', next: (n) => `The sheet goes on at slot ${n}`, page: (a, b) => `Sheet ${a} of ${b}`, pickSome: 'Select what you want to label.', small: 'Small labels only hold the code: the HomeHoard scanner opens them, not the phone camera.', w: 'Width (mm)', h: 'Height (mm)', cols: 'Columns', rows: 'Rows', gapx: 'Gap across', gapy: 'Gap down',
    style: 'Finish', relief: 'Raised, second colour by layer', inlay: 'Two colours, flush', engraved: 'Sunken, base in another colour', mount: 'Mounting', mnone: 'None', hole: 'Hole', tape: 'Recess for adhesive', size: 'Size', autosize: 'As needed', text: 'With the name beside it', base: 'Base', code: 'Code', bedx: 'Bed width (mm)', bedy: 'Bed depth (mm)', make3d: 'Create in Vulcan', plate: (i, n) => `Plate ${i} · ${n}`, seeIn: 'See in Vulcan', slicer: 'Open in the slicer', opened: 'Open in the slicer', made: 'Saved in Vulcan', working: 'Making the labels…',
    phone: 'Phone access', phoneOn: { private: 'private network', home: 'home network', fixed: 'fixed address' }, phoneOff: 'not chosen', privateTitle: 'Private network of your devices', privateText: 'Works at home and away, and the page can use the camera. The phone needs Tailscale.', homeTitle: 'Home network', homeText: 'Only the label pages, and only inside the home. The firewall may ask for permission the first time.', on: 'Turn on', off: 'Turn off', missing: 'Tailscale is not installed on this computer.', stopped: 'Tailscale is installed but not connected.', enable: 'HTTPS has to be enabled in your network', publicWarn: 'That address is open to the internet, so labels do not use it.', tryIt: 'Try it: scan this with the phone', printedWith: 'Address on the labels', autoAddress: 'The best one that is on', lost: (u) => `Some labels were printed with ${u}, which no longer leads here.`, close: 'Close', needPhone: 'First choose how the phone gets here.', printed: (d) => `printed ${d}`, room: 'room', container: 'furniture',
  },
});
const $ = (id) => document.getElementById(id);
const remember = (key, value) => { try { if (value === undefined) return JSON.parse(localStorage.getItem('homehoard.labels.' + key) || 'null'); localStorage.setItem('homehoard.labels.' + key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } return null; };
const tool = (name, args = {}) => api('/api/ui/call', { tool: name, arguments: args });

let data = { things: [], rooms: [], templates: [], phone: null };
const chosen = new Set();
let medium = remember('medium') === '3d' ? '3d' : 'paper';
let turn = 0, pageAt = 0, result = null;

// ------------------------------------------------------------------ la página
document.documentElement.lang = lang;
document.title = `${X.title} · HomeHoard`;
$('app').innerHTML = `<header class="top"><a href="/" class="button" aria-label="${X.back}">${icon('back')}</a><h1>${X.title}</h1><button type="button" id="phone-button">${icon('scan')}<span id="phone-state"></span></button></header>
<div class="work">
  <section class="choose" aria-label="${X.find}">
    <div class="filters"><input id="q" type="search" placeholder="${X.find}" aria-label="${X.find}"><select id="room" aria-label="${X.allRooms}"></select></div>
    <div class="filters"><label class="check"><input type="checkbox" id="fresh"> ${X.fresh}</label><button type="button" id="all">${X.all}</button><button type="button" id="none">${X.none}</button></div>
    <ul id="things"></ul>
    <div class="blanks"><label for="blank">${X.blanks}</label><input id="blank" type="number" min="0" max="300" value="0" inputmode="numeric"><p class="muted small">${X.blanksHelp}</p></div>
  </section>
  <section class="make">
    <div class="tabs" role="tablist"><button type="button" role="tab" data-medium="paper">${X.paper}</button><button type="button" role="tab" data-medium="3d">${X.plastic}</button></div>
    <form id="paper" class="options">
      <label class="two">${X.sheet}<select name="template"></select></label>
      <div id="custom" class="grid two" hidden>${[['w', 60], ['h', 30], ['cols', 3], ['rows', 8], ['gap_x', 0], ['gap_y', 0]].map(([k, v]) => `<label>${X[k.replace('_', '')]}<input type="number" step="any" min="0" name="${k}" value="${v}"></label>`).join('')}</div>
      <label>${X.start}<input type="number" name="start" min="1" value="1"></label><label>${X.copies}<input type="number" name="copies" min="1" max="100" value="1"></label>
      <label class="two">${X.symbol}<select name="symbol">${['auto', 'qr', 'datamatrix', 'short'].map((k) => `<option value="${k}">${X[k]}</option>`).join('')}</select></label>
      <label class="check two"><input type="checkbox" name="outline"> ${X.outline}</label>
      <details class="two"><summary>${X.nudge}</summary><div class="grid"><label>${X.right}<input type="number" step="0.1" name="offset_x" value="0"></label><label>${X.down}<input type="number" step="0.1" name="offset_y" value="0"></label></div></details>
      <button type="submit" class="primary two">${X.makePdf}</button>
    </form>
    <form id="plastic" class="options" hidden>
      <label class="two">${X.style}<select name="style">${['relief', 'inlay', 'engraved'].map((k) => `<option value="${k}">${X[k]}</option>`).join('')}</select></label>
      <label>${X.mount}<select name="mount"><option value="none">${X.mnone}</option><option value="hole">${X.hole}</option><option value="tape">${X.tape}</option></select></label>
      <label>${X.symbol}<select name="symbol">${['auto', 'qr', 'datamatrix', 'short'].map((k) => `<option value="${k}">${X[k]}</option>`).join('')}</select></label>
      <label class="check two"><input type="checkbox" name="text" checked> ${X.text}</label>
      <label>${X.w}<input type="number" step="any" min="8" name="width_mm" placeholder="${X.autosize}"></label><label>${X.h}<input type="number" step="any" min="8" name="height_mm" placeholder="${X.autosize}"></label>
      <label>${X.base}<input type="color" name="colour_base" value="#ffffff"></label><label>${X.code}<input type="color" name="colour_code" value="#111111"></label>
      <label>${X.bedx}<input type="number" min="60" name="bed_x_mm" value="256"></label><label>${X.bedy}<input type="number" min="60" name="bed_y_mm" value="256"></label>
      <label>${X.copies}<input type="number" name="copies" min="1" max="50" value="1"></label>
      <button type="submit" class="primary two">${X.make3d}</button>
    </form>
    <div id="result" role="status"></div>
  </section>
  <section class="preview" aria-live="polite"><div id="notes"></div><div id="page"></div></section>
</div>`;

// ------------------------------------------------------------------ qué se etiqueta
const visible = () => {
  const q = $('q').value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''), room = $('room').value, fresh = $('fresh').checked;
  return data.things.filter((t) => (!room || t.room === room) && (!fresh || !t.printed) && (!q || q.split(/\s+/).every((w) => (t.name + ' ' + t.where + ' ' + (t.code || '')).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').includes(w))));
};
const keyOf = (t) => `${t.kind}:${t.id}`;
function drawThings() {
  $('things').innerHTML = visible().map((t) => `<li><label class="check"><input type="checkbox" value="${esc(keyOf(t))}" ${chosen.has(keyOf(t)) ? 'checked' : ''}><span><strong>${esc(t.name)}</strong><small>${esc([t.kind === 'item' ? t.where : `${X[t.kind]} · ${t.where}`, t.printed ? X.printed(day(t.printed)) : ''].filter(Boolean).join(' · '))}</small></span></label></li>`).join('');
}
const wanted = () => ({ targets: data.things.map(keyOf).filter((k) => chosen.has(k)), blank: Math.max(0, Math.min(300, Number($('blank').value) || 0)) });

// ------------------------------------------------------------------ vista previa
const val = (f, k) => f.elements[k].value.trim();
function paperArgs() {
  const f = $('paper'), custom = val(f, 'template') === 'custom';
  return { ...wanted(), ...(custom ? { custom: Object.fromEntries(['w', 'h', 'cols', 'rows', 'gap_x', 'gap_y'].map((k) => [k, Number(val(f, k))])) } : { template: val(f, 'template') }),
    start: Number(val(f, 'start')) || 1, copies: Number(val(f, 'copies')) || 1, symbol: val(f, 'symbol'), outline: f.elements.outline.checked, offset_x: Number(val(f, 'offset_x')) || 0, offset_y: Number(val(f, 'offset_y')) || 0 };
}
function plasticArgs() {
  const f = $('plastic'), n = (k) => (val(f, k) ? { [k]: Number(val(f, k)) } : {});
  return { ...wanted(), style: val(f, 'style'), mount: val(f, 'mount'), symbol: val(f, 'symbol'), text: f.elements.text.checked, colour_base: val(f, 'colour_base'), colour_code: val(f, 'colour_code'), copies: Number(val(f, 'copies')) || 1, ...n('width_mm'), ...n('height_mm'), ...n('bed_x_mm'), ...n('bed_y_mm') };
}
async function preview() {
  const mine = ++turn, w = wanted(), count = w.targets.length + w.blank;
  for (const id of ['paper', 'plastic']) $(id).querySelector('[type=submit]').disabled = !count;
  $('notes').innerHTML = '';
  if (!count) { $('page').innerHTML = `<p class="muted">${X.pickSome}</p>`; result = null; return; }
  try {
    const args = medium === 'paper' ? paperArgs() : plasticArgs();
    if (medium === 'paper') delete args.outline;
    const r = medium === 'paper' ? await api('/api/labels/preview', args) : await tool('home_label_print3d', { ...args, preview: true });
    if (mine !== turn) return;
    if (r.ok === false) throw new Error(r.message);
    result = r;
    drawPreview();
  } catch (e) {
    if (mine !== turn) return;
    $('page').innerHTML = e.code === 'no_phone_address' ? `<p>${X.needPhone}</p><button type="button" class="primary" data-phone>${X.phone}</button>` : `<p class="error">${esc(e.message)}</p>`;
  }
}
function drawPreview() {
  const pages = medium === 'paper' ? result.pages : result.plates.map((p) => p.svg);
  pageAt = Math.min(pageAt, pages.length - 1);
  const total = medium === 'paper' ? result.page_count : pages.length;
  const notes = [`<strong>${X.chosen(result.count)}</strong>`, medium === 'paper' && result.slots > 1 ? X.next(result.next_slot) : '', medium === '3d' && result.labels[0] ? `${result.labels[0].size_mm.map((v) => Math.round(v * 10) / 10).join(' × ')} mm` : ''].filter(Boolean).join(' · ');
  $('notes').innerHTML = `<p>${notes}</p>${result.labels.some((l) => !l.opens) ? `<p class="muted">${X.small}</p>` : ''}${total > 1 ? `<p class="turn"><button type="button" data-turn="-1" ${pageAt ? '' : 'disabled'}>${icon('left')}</button>${X.page(pageAt + 1, total)}<button type="button" data-turn="1" ${pageAt < pages.length - 1 ? '' : 'disabled'}>${icon('right')}</button></p>` : ''}`;
  $('page').innerHTML = pages[pageAt];
}
let wait = 0;
const soon = () => { clearTimeout(wait); wait = setTimeout(preview, 250); };

// ------------------------------------------------------------------ hacer
$('paper').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = e.target.querySelector('[type=submit]'); b.disabled = true;
  const tab = window.open('', '_blank');
  try {
    const r = await tool('home_label_sheet', paperArgs()), url = new URL(r.url).pathname;
    if (tab) tab.location = url;
    $('result').innerHTML = `<p>${X.pdfReady} <a href="${url}" target="_blank">${X.open}</a></p>`;
    if (r.slots > 1) $('paper').elements.start.value = r.next_slot;
    $('blank').value = 0;
    await load();
  } catch (err) { tab?.close(); toast(err.message, { bad: true }); } finally { b.disabled = false; }
});
$('plastic').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = e.target.querySelector('[type=submit]'); b.disabled = true;
  $('result').innerHTML = `<p class="muted">${X.working}</p>`;
  try {
    const r = await tool('home_label_print3d', plasticArgs());
    if (!r.ok) throw new Error(r.message);
    $('result').innerHTML = `<p>${X.made}</p><ul class="plates">${r.plates.map((p, i) => `<li><span>${X.plate(i + 1, X.chosen(p.count))}</span><button type="button" data-open="${esc(p.ref)}">${X.seeIn}</button><button type="button" data-slice="${p.model_id}">${X.slicer}</button></li>`).join('')}</ul>`;
    $('blank').value = 0;
    await load();
  } catch (err) { $('result').innerHTML = ''; toast(err.message, { bad: true }); } finally { b.disabled = false; }
});

// ------------------------------------------------------------------ cómo llega el móvil
function phoneState(p = data.phone) { $('phone-state').textContent = `${X.phone}: ${p?.source ? X.phoneOn[p.source] : X.phoneOff}`; $('phone-button').classList.toggle('primary', !p?.source); }
function drawPhone(p) {
  data.phone = p; phoneState();
  const urls = [p.private.published && !p.private.public ? p.private.url : '', p.home.url, p.home.address_url].filter(Boolean);
  const door = (id, title, text, on, body) => `<section><h3>${title}</h3><p class="muted">${text}</p>${body}<button type="button" class="${on ? '' : 'primary'}" data-door="${id}" data-on="${on ? '' : '1'}" ${id === 'private' && p.private.state !== 'ready' ? 'disabled' : ''}>${on ? X.off : X.on}</button></section>`;
  $('phone').innerHTML = `<form method="dialog"><header><h2>${X.phone}</h2><button aria-label="${X.close}">${icon('close')}</button></header></form>
    ${p.lost.map((u) => `<p class="error">${esc(X.lost(u))}</p>`).join('')}
    ${door('private', X.privateTitle, X.privateText, p.private.published, p.private.state === 'missing' ? `<p>${X.missing}</p>` : p.private.state === 'off' ? `<p>${X.stopped}</p>` : p.private.public ? `<p class="error">${X.publicWarn}</p>` : p.private.enable_url ? `<p><a href="${esc(p.private.enable_url)}" target="_blank" rel="noreferrer">${X.enable}</a></p>` : p.private.error ? `<p class="error">${esc(p.private.error)}</p>` : p.private.published ? `<p><code>${esc(p.private.url)}</code></p>` : '')}
    ${door('home', X.homeTitle, X.homeText, p.home.on, p.home.error ? `<p class="error">${esc(p.home.error)}</p>` : p.home.running ? `<p>${[p.home.url, p.home.address_url].filter(Boolean).map((u) => `<code>${esc(u)}</code>`).join('<br>')}</p>` : '')}
    ${urls.length ? `<section><label>${X.printedWith}<select id="address"><option value="">${X.autoAddress}</option>${[...new Set([...urls, p.fixed].filter(Boolean))].map((u) => `<option ${u === p.fixed ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
      <figure><img width="170" height="170" alt="QR" src="/api/labels/code.svg?text=${encodeURIComponent((p.address + '/t/').toUpperCase())}"><figcaption>${X.tryIt}<br><code>${esc(p.address)}/t/</code></figcaption></figure></section>` : ''}`;
}
async function openPhone() { drawPhone(data.phone); if (!$('phone').open) $('phone').showModal(); drawPhone(await tool('home_phone_access', { refresh: true })); }
$('phone').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-door]');
  if (!b) return;
  b.disabled = true;
  try { drawPhone(await tool('home_phone_access', { [b.dataset.door]: !!b.dataset.on })); soon(); } catch (err) { toast(err.message, { bad: true }); b.disabled = false; }
});
$('phone').addEventListener('change', async (e) => { if (e.target.id === 'address') { drawPhone(await tool('home_phone_access', { address: e.target.value })); soon(); } });

// ------------------------------------------------------------------ arranque
async function load() {
  data = await api('/api/labels/things');
  const room = $('room').value;
  $('room').innerHTML = `<option value="">${X.allRooms}</option>` + data.rooms.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
  $('room').value = room;
  const sheet = $('paper').elements.template;
  if (!sheet.options.length) {
    sheet.innerHTML = data.templates.map((t) => `<option value="${t.id}">${t.w} × ${t.h} mm · ${t.cols * t.rows > 1 ? X.perSheet(t.cols * t.rows) : X.roll}${t.code ? ` · ${t.code}` : ''}</option>`).join('') + `<option value="custom">${X.custom}</option>`;
    sheet.value = remember('template') || 'a4-21';
    if (!sheet.value) sheet.value = 'a4-21';
    $('custom').hidden = sheet.value !== 'custom';
  }
  phoneState(); drawThings(); preview();
}
function show(which) {
  medium = which; remember('medium', which); pageAt = 0;
  $('paper').hidden = which !== 'paper'; $('plastic').hidden = which !== '3d'; $('result').innerHTML = '';
  document.querySelectorAll('[data-medium]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.medium === which)));
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button,rect.slot');
  if (!b) return;
  if (b.dataset.medium) { show(b.dataset.medium); preview(); }
  else if (b.dataset.turn) { pageAt += Number(b.dataset.turn); drawPreview(); }
  else if (b.dataset.slot && medium === 'paper' && !pageAt) { $('paper').elements.start.value = b.dataset.slot; preview(); }
  else if (b.dataset.phone !== undefined || b.id === 'phone-button') openPhone();
  else if (b.id === 'all') { visible().forEach((t) => chosen.add(keyOf(t))); drawThings(); preview(); }
  else if (b.id === 'none') { chosen.clear(); drawThings(); preview(); }
  else if (b.dataset.open) { const r = await api('/api/family/open', { uri: b.dataset.open, start: true }).catch((err) => ({ ok: false, reason: err.message })); if (!r.ok) toast(r.reason || r.error, { bad: true }); }
  else if (b.dataset.slice) { try { const r = await tool('home_label_slice', { model: Number(b.dataset.slice) }); if (!r.ok) throw new Error(r.message); toast(X.opened); } catch (err) { toast(err.message, { bad: true }); } }
});
$('things').addEventListener('change', (e) => { e.target.checked ? chosen.add(e.target.value) : chosen.delete(e.target.value); soon(); });
for (const id of ['q', 'room', 'fresh']) $(id).addEventListener('input', drawThings);
$('blank').addEventListener('input', soon);
$('paper').addEventListener('input', (e) => { if (e.target.name === 'template') { remember('template', e.target.value); $('custom').hidden = e.target.value !== 'custom'; $('paper').elements.start.value = 1; } soon(); });
$('plastic').addEventListener('input', soon);
for (const key of (new URLSearchParams(location.search).get('de') || '').split(',')) if (/^(item|container|room):/.test(key)) chosen.add(key);
show(new URLSearchParams(location.search).get('en') === '3d' ? '3d' : medium);
load().catch((e) => toast(e.message, { bad: true }));
