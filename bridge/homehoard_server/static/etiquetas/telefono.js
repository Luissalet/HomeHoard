// La página de una etiqueta en el móvil: qué es, qué le toca, sus papeles, y lo que se hace de pie delante de ella.
// Todo sale de /api/t/…; lo que tarda (papeles, piezas, manual) se pide aparte para que la página salga al momento.
import { L, lang, day, days, num } from './textos.js';
import { esc, api, call, toast, pickPhoto, icon } from './comun.js';
import { openReader, readPhoto } from './lector.js';
import * as looks from './fotos.js';

const main = document.getElementById('main'), bar = document.getElementById('bar'), strip = document.getElementById('strip');
const sheet = document.getElementById('sheet'), viewer = document.getElementById('viewer');
let seen = null;          // lo que contestó la última etiqueta
let papers = null;

// ------------------------------------------------------------------ guardar cosas leyendo una detrás de otra
const KEEP_MS = 20 * 60e3;
const session = {
  get() {
    try {
      const s = JSON.parse(localStorage.getItem('homehoard.mover') || 'null');
      return s && Date.now() - s.at < KEEP_MS ? s : null;
    } catch { return null; }
  },
  set(s) { try { s ? localStorage.setItem('homehoard.mover', JSON.stringify({ ...s, at: Date.now() })) : localStorage.removeItem('homehoard.mover'); } catch { /* sin almacenamiento */ } drawStrip(); },
};
function drawStrip() {
  const s = session.get();
  strip.hidden = !s;
  if (!s) return;
  strip.innerHTML = `<span>${s.out ? L.takingOut : esc(L.puttingIn(s.name))}</span><button type="button" data-do="stop">${L.finish}</button>`;
}
async function moveOne(code) {
  const s = session.get();
  const out = await call('home_scan_move', s.out ? { codes: [code], out: true } : { codes: [code], into: s.id });
  session.set(s);
  if (!out.moved.length) throw Object.assign(new Error(out.failed[0]?.message || L.failed), { code: out.failed[0]?.reason });
  return out.moved[0];
}
const undoMove = (m) => call('home_move_item', { item: m.id, location: m.from });

// ------------------------------------------------------------------ ir a una etiqueta
const codeIn = (path) => (/^\/t\/([0-9a-z-]{5,7})\/?$/i.exec(path) || [])[1] || '';
/** `arrive`: se acaba de leer la etiqueta. Solo entonces se guarda la cosa en el sitio que toca; volver atrás, recargar o deshacer no mueven nada. */
async function go(code, { push = true, arrive = true } = {}) {
  if (push) history.pushState({}, '', code ? `/t/${code}` : '/t/');
  closeSheet(); viewer.hidden = true; papers = null;
  window.scrollTo(0, 0);
  if (!code) { seen = null; return home(); }
  main.setAttribute('aria-busy', 'true');
  try {
    seen = await api(`/api/t/${encodeURIComponent(code)}`);
  } catch (e) {
    seen = null;
    main.innerHTML = `<h1>${e.code === 'unknown_label' ? L.unknown : L.failed}</h1><p>${e.code === 'unknown_label' ? L.unknownHelp(esc(code.toUpperCase())) : esc(e.message)}</p>`;
    bar.innerHTML = button('read', L.read, 'scan', 'primary');
    return;
  } finally { main.removeAttribute('aria-busy'); }
  const s = arrive ? session.get() : null;
  if (s && seen.kind === 'item') {
    try { const m = await moveOne(seen.code); seen = await api(`/api/t/${seen.code}`); draw(); return notice(m, s); } catch (e) { toast(e.message, { bad: true }); }
  } else if (s && !s.out && (seen.kind === 'container' || seen.kind === 'room') && s.id !== seen.id) {
    session.set({ ...s, id: seen.id, name: seen.name });
    toast(L.nowInto(seen.name));
  }
  draw();
}
function notice(m, s) {
  const text = s.out ? L.takenOut(m.name) : m.changed ? L.putIn(m.name, s.name) : L.alreadyIn(m.name, s.name);
  toast(text, m.changed ? { action: L.undo, run: async () => { await undoMove(m); again(); } } : {});
}
async function goTo(kind, id) { go((await api(`/api/t/code?kind=${kind}&id=${encodeURIComponent(id)}`)).code); }
addEventListener('popstate', () => go(codeIn(location.pathname), { push: false, arrive: false }));

// ------------------------------------------------------------------ piezas de la página
const button = (act, text, ico = '', cls = '', data = '') => `<button type="button" class="${cls}" data-do="${act}" ${data}>${ico ? icon(ico) : ''}<span>${text}</span></button>`;
const section = (id, title, body, extra = '') => body ? `<section id="${id}"><h2>${title}</h2>${extra}${body}</section>` : '';
const amount = (i) => (i.quantity ?? 1) === 1 && !i.unit ? '' : `${num(i.quantity ?? 1)}${i.unit ? ' ' + esc(i.unit) : ''}`;
const crumbs = (place) => place.map((p) => `<a href="#" data-do="place" data-kind="${p.kind}" data-id="${esc(p.id)}">${esc(p.name)}</a>`).join('<i>›</i>');

function warrantyLine(w, basis) {
  if (!w) return `<p class="muted">${L.noWarranty}</p>`;
  const state = w.active ? (w.days_left <= 60 ? 'soon' : 'ok') : 'over';
  return `<p class="state ${state}"><strong>${w.active ? L.warrantyUntil(day(w.until)) : L.warrantyEnded(day(w.until))}</strong>${w.active ? `<span>${L.left(days(w.days_left))}</span>` : ''}</p>${basis ? `<p class="muted small">${esc(basis)}</p>` : ''}`;
}
function taskRow(t) {
  const late = t.days !== null && t.days < 0;
  const when = t.days === null ? L.noDate : late ? L.late(days(-t.days)) : t.days === 0 ? L.today : L.inDays(days(t.days));
  return `<li class="row ${late ? 'late' : ''}" data-task="${t.id}"><div><strong>${esc(t.title)}</strong><span>${when}</span>${t.last_done ? `<span>${L.lastDone(day(t.last_done))}</span>` : ''}</div>${button('done', L.done, 'check', late ? 'primary' : '', `data-id="${t.id}"`)}</li>`;
}
function partRow(p, fault = '') {
  const meta = [p.recipe_text, p.grams ? `${num(Math.round(p.grams))} g` : '', p.size_mm ? p.size_mm.map((v) => num(Math.round(v * 10) / 10)).join(' × ') + ' mm' : '', p.last_print ? L.printedOn(day(p.last_print)) : ''].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
  return `<li class="row part">${p.thumb ? `<img src="${p.thumb}" alt="" loading="lazy">` : `<span class="noimg">${icon('cube')}</span>`}<div><strong>${esc(p.label || p.name || L.part)}</strong>${meta}</div>${button('print', L.print, 'print', fault ? 'primary' : '', `data-ref="${esc(p.ref)}" data-name="${esc(p.label || p.name || '')}" data-fault="${fault}"`)}</li>`;
}
function faultCard(f) {
  const steps = f.steps.map((s) => `<li><span>${esc(L.step[s.what] || s.what)}${s.text ? `: ${esc(s.text)}` : ''}</span><time>${day(new Date(s.at).toISOString().slice(0, 10))}</time></li>`).join('');
  return `<article class="fault"><h3>${esc(f.title)}</h3><p class="muted">${L.brokenSince(day(f.opened))}</p>${f.note ? `<p>${esc(f.note)}</p>` : ''}${steps ? `<ul class="steps">${steps}</ul>` : ''}
    <div class="actions">${button('repair', L.findPart, 'cube', '', `data-id="${f.id}"`)}${button('order', L.order, 'cart', '', `data-id="${f.id}"`)}${button('fix', L.fixed, 'check', 'primary', `data-id="${f.id}"`)}</div></article>`;
}

// ------------------------------------------------------------------ una cosa
function drawItem(v) {
  const bits = [amount(v), v.loaned ? L.lent(num(v.loaned)) : ''].filter(Boolean).join(', ');
  const card = [[L.model, [v.card.brand, v.card.model].filter(Boolean).join(' ')], [L.serial, v.card.serial], [L.bought, [v.card.purchase_date && day(v.card.purchase_date), v.card.store, v.card.price != null && num(v.card.price, 2) + ' €'].filter(Boolean)]]
    .filter(([, x]) => x?.length).map(([k, x]) => `<dt>${k}</dt><dd>${[x].flat().map((y) => `<span>${esc(y)}</span>`).join('')}</dd>`).join('');
  const spare = v.consumables.map((c) => `<li>${esc([c.name, c.spec].filter(Boolean).join(', '))}${c.qty ? ` × ${c.qty}` : ''}</li>`).join('');
  main.innerHTML = `
    <header class="thing">${v.photo ? `<button type="button" class="photo" data-do="photo" aria-label="${L.changePhoto}"><img src="${esc(v.photo)}" alt="${esc(v.name)}"></button>` : ''}
      <div><h1>${esc(v.name)}</h1>${bits ? `<p class="qty">${bits}</p>` : ''}<p class="crumbs">${icon('pin')}<span>${crumbs(v.place)}</span></p>
      ${v.photo ? '' : `<button type="button" class="link" data-do="photo">${L.addPhoto}</button>`}</div></header>
    ${section('averia', L.faults, v.faults.map(faultCard).join(''))}
    ${section('tareas', L.maintenance, v.tasks.length ? `<ul class="list">${v.tasks.map(taskRow).join('')}</ul>` : '')}
    ${section('garantia', L.warranty, `<div id="warranty">${warrantyLine(v.warranty)}</div>`)}
    ${v.has_papers || v.card.manual_url ? section('manual', L.manual, `<div id="manual-body"></div>`) : ''}
    ${v.has_papers ? section('papeles', L.papers, `<div id="papers-body"><p class="muted">${L.loading}</p></div>`) : ''}
    ${section('piezas', L.parts, `<div id="parts-body">${v.parts.length ? `<ul class="list">${v.parts.map((p) => partRow(p)).join('')}</ul>` : `<p class="muted">${L.loading}</p>`}</div>`)}
    ${card || spare || v.note ? section('ficha', L.card, `${v.note ? `<p>${esc(v.note)}</p>` : ''}<dl>${card}</dl>${spare ? `<h3>${L.spares}</h3><ul class="plain">${spare}</ul>` : ''}`) : ''}
    ${section('historial', L.history, `<ul class="history">${v.history.map((h) => `<li><time>${day(h.day)}</time><span>${esc(L.event[h.what] ? L.event[h.what](h.text, h.detail) : h.text)}</span></li>`).join('')}</ul>`)}
    <p class="code"><span>${esc(v.code)}</span>${v.full ? `<a href="/item/${encodeURIComponent(v.id)}">${L.openFull}</a>` : ''}</p>`;
  bar.innerHTML = button('broken', L.broken, 'broken') + button('move', L.store, 'box') + button('read', L.read, 'scan');
  if (document.getElementById('manual-body')) drawManual(v);
  loadLater(v);
}
async function loadLater(v) {
  const still = () => seen === v;
  if (v.has_papers) api(`/api/t/${v.code}/papers`).then((p) => {
    if (!still()) return;
    papers = p;
    const box = document.getElementById('papers-body');
    box.innerHTML = p.ok ? (p.documents.length ? `<ul class="list">${p.documents.map((d) => `<li><button type="button" class="row" data-do="paper" data-doc="${esc(d.id)}">${icon(d.kind === 'manual' ? 'book' : 'paper')}<div><strong>${esc(L.paper[d.kind] || d.kind_label || d.title)}</strong>${[d.title, d.issue_date && day(d.issue_date)].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div></button></li>`).join('')}</ul>` : `<p class="muted">${L.noPapers}</p>`)
      : `<p class="muted">${esc(p.reason === 'hub_down' ? L.hubDown : L.kafkaDown)}</p>${button('retry', L.retry)}`;
    if (p.warranty) document.getElementById('warranty').innerHTML = warrantyLine(p.warranty, p.warranty_basis);
    drawManual(v);
  }).catch(() => { if (still()) document.getElementById('papers-body').innerHTML = `<p class="muted">${L.kafkaDown}</p>${button('retry', L.retry)}`; });
  api(`/api/t/${v.code}/parts`).then((p) => {
    if (!still()) return;
    v.parts = p.parts;
    document.getElementById('parts-body').innerHTML = (p.parts.length ? `<ul class="list">${p.parts.map((x) => partRow(x)).join('')}</ul>` : `<p class="muted">${p.ok ? L.noParts : p.reason === 'library_off' ? L.vulcanOff : L.vulcanDown}</p>`) + (p.ok ? button('parts', p.parts.length ? L.addPart : L.searchParts, 'search') : button('retry', L.retry));
  }).catch(() => { if (still()) document.getElementById('parts-body').innerHTML = `<p class="muted">${L.vulcanDown}</p>`; });
}

// ------------------------------------------------------------------ el manual, por la página que hace falta
function drawManual(v) {
  const box = document.getElementById('manual-body');
  if (!box) return;
  const doc = papers?.documents?.find((d) => d.kind === 'manual');
  const pages = v.pages.map((m) => `<li><button type="button" class="page" data-do="open-page" data-doc="${esc(m.doc_id)}" data-page="${m.page}"><img loading="lazy" src="/api/t/${v.code}/doc/${encodeURIComponent(m.doc_id)}/${m.page}.png" alt=""><span>${esc(m.label || L.pageN(m.page))}</span></button></li>`).join('');
  box.innerHTML = `${pages ? `<ul class="pages">${pages}</ul>` : ''}
    ${v.has_papers ? `<form data-form="manual" class="find"><input type="search" name="q" placeholder="${L.manualSearch}" aria-label="${L.manualSearch}" enterkeyhint="search"><button type="submit" aria-label="${L.search}">${icon('search')}</button></form><div id="manual-hits"></div>` : ''}
    ${doc ? button('open-page', L.openManual, 'book', 'wide', `data-doc="${esc(doc.id)}" data-page="1"`) : v.card.manual_url ? `<a class="button wide" href="${esc(v.card.manual_url)}" target="_blank" rel="noreferrer">${L.openManual}</a>` : ''}`;
  if (v.has_papers && !pages && (v.faults.length || v.tasks.some((t) => t.days !== null && t.days < 0))) searchManual('');
}
async function searchManual(q) {
  const box = document.getElementById('manual-hits');
  if (!box) return;
  const v = seen;
  if (q) box.innerHTML = `<p class="muted">${L.loading}</p>`;
  let r;
  try { r = await api(`/api/t/${v.code}/manual?q=${encodeURIComponent(q)}`); } catch { r = { ok: false, results: [] }; }
  if (seen !== v) return;
  if (!r.results.length) { box.innerHTML = q ? `<p class="muted">${r.ok ? L.notInManual : L.kafkaDown}</p>` : ''; return; }
  box.innerHTML = `${q ? '' : `<p class="muted small">${esc(L.about(r.query))}</p>`}<ul class="list">${r.results.map((h) => `<li><button type="button" class="row" data-do="open-page" data-doc="${esc(h.doc_id)}" data-page="${h.page}" data-label="${esc(r.query)}"><div><strong>${L.pageN(h.page)}</strong><span>${esc(h.snippet)}</span></div></button></li>`).join('')}</ul>`;
}
function openPage(doc, page, label = '') {
  const v = seen, src = `/api/t/${v.code}/doc/${encodeURIComponent(doc)}`;
  const mark = v.pages.find((m) => m.doc_id === doc && m.page === page);
  const manual = papers?.documents?.find((d) => d.id === doc)?.kind === 'manual' || mark || label;
  viewer.hidden = false;
  viewer.innerHTML = `<header><button type="button" data-do="close-viewer">${icon('back')}<span>${esc(v.name)}</span></button><a class="button" href="${src}/file" target="_blank">${L.original}</a></header>
    <div class="sheetpage"><p class="muted">${L.loading}</p></div>
    <footer><button type="button" data-do="turn" data-doc="${esc(doc)}" data-page="${page - 1}" ${page < 2 ? 'disabled' : ''} aria-label="${L.previous}">${icon('left')}</button>
    ${manual ? button(mark ? 'unmark' : 'mark', mark ? L.unmark : L.mark, 'star', mark ? 'on' : '', `data-doc="${esc(doc)}" data-page="${page}" data-mark="${mark?.id || ''}" data-label="${esc(label)}"`) : `<span>${L.pageN(page)}</span>`}
    <button type="button" data-do="turn" data-doc="${esc(doc)}" data-page="${page + 1}" aria-label="${L.next}">${icon('right')}</button></footer>`;
  const img = new Image(), box = viewer.querySelector('.sheetpage');
  img.alt = L.pageN(page);
  img.onload = () => { box.replaceChildren(img); img.onclick = () => box.classList.toggle('zoom'); };
  img.onerror = async () => {
    const r = await fetch(`${src}/${page}.png`).then((x) => x.json()).catch(() => ({}));
    box.innerHTML = `<p>${r.code === 'no_page' ? L.noPage : L.kafkaDown}</p>`;
    if (r.code === 'no_page') viewer.querySelector('footer button:last-child').disabled = true;
  };
  img.src = `${src}/${page}.png`;
}

// ------------------------------------------------------------------ un cajón, una caja, una habitación
function drawPlace(v) {
  const s = session.get();
  const row = (i) => `<li><button type="button" class="row" data-do="go" data-kind="item" data-id="${esc(i.id)}" data-code="${i.code || ''}">${i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : `<span class="noimg">${icon('box')}</span>`}<div><strong>${esc(i.name)}</strong>${[amount(i), i.broken ? L.isBroken : '', i.due ? L.isDue : ''].filter(Boolean).map((x) => `<span>${x}</span>`).join('')}</div></button></li>`;
  main.innerHTML = `<header class="thing"><div><h1>${esc(v.name)}</h1>${v.place.length ? `<p class="crumbs">${icon('pin')}<span>${crumbs(v.place)}</span></p>` : ''}</div></header>
    <section id="fotos" hidden></section>
    ${section('tareas', L.maintenance, v.tasks.length ? `<ul class="list">${v.tasks.map(taskRow).join('')}</ul>` : '')}
    ${section('dentro', v.kind === 'room' ? L.loose : L.inside, v.items.length ? `<ul class="list">${v.items.map(row).join('')}</ul>` : v.containers.length ? '' : `<p class="muted">${L.empty}</p>`)}
    ${section('colecciones', L.collections, v.collections?.length ? `<ul class="list">${v.collections.map((c) => `<li><a class="row" href="/colecciones/${esc(c.id)}"><span class="noimg">${icon('star')}</span><div><strong>${esc(c.name)}</strong><span>${num(c.count)}</span></div></a></li>`).join('')}</ul>` : '')}
    ${section('muebles', L.containers, v.containers.length ? `<ul class="list">${v.containers.map((c) => `<li><button type="button" class="row" data-do="go" data-kind="container" data-id="${esc(c.id)}" data-code="${c.code || ''}"><span class="noimg">${icon('drawer')}</span><div><strong>${esc(c.name)}</strong><span>${L.things(c.count)}</span></div></button></li>`).join('')}</ul>` : '')}
    <p class="code"><span>${esc(v.code)}</span>${v.full ? `<a href="/${v.kind}/${encodeURIComponent(v.id)}">${L.openFull}</a>` : ''}</p>`;
  bar.innerHTML = button('take-out', L.takeOut, 'out') + button('photos', L.photos, 'camera') + button('put-in', s && !s.out && s.id === v.id ? L.keepReading : L.putHere, 'in', 'primary');
  looks.load(v, () => seen === v);
}

// ------------------------------------------------------------------ una etiqueta que todavía no es de nada
let draft = {};
function drawBlank(v) {
  draft = { photo: '', place: null };
  const last = session.get();
  main.innerHTML = `<h1>${L.blank}</h1><p class="muted">${v.was ? esc(L.wasOf(v.was)) : L.blankHelp}</p>
    <form data-form="new"><label>${L.name}<input name="name" required maxlength="160" autocomplete="off"></label>
    <label>${L.where}<input name="where" list="places" autocomplete="off" value="${esc(last && !last.out ? last.name : '')}" placeholder="${L.wherePlaceholder}" data-find="places"></label><datalist id="places"></datalist>
    <button type="button" data-do="draft-photo">${icon('camera')}<span>${L.addPhoto}</span></button><div id="draft"></div>
    <button type="submit" class="primary wide">${L.create}</button></form>
    <section><h2>${L.already}</h2><form data-form="assign" class="find"><input type="search" name="q" placeholder="${L.findPlaceholder}" aria-label="${L.findPlaceholder}" data-find="assign"><button type="submit" aria-label="${L.search}">${icon('search')}</button></form><div id="assign-hits"></div></section>
    <p class="code">${esc(v.code)}</p>`;
  if (last && !last.out) draft.place = { id: last.id, name: last.name };
  bar.innerHTML = button('read', L.read, 'scan', 'primary');
}

// ------------------------------------------------------------------ sin etiqueta delante
async function home() {
  main.innerHTML = `<h1>${L.home}</h1><form data-form="find" class="find"><input type="search" name="q" placeholder="${L.findPlaceholder}" aria-label="${L.findPlaceholder}" data-find="home"><button type="submit" aria-label="${L.search}">${icon('search')}</button></form><div id="hits"></div><div id="open-faults"></div>`;
  bar.innerHTML = button('read', L.read, 'scan', 'primary');
  try {
    const { faults } = await call('home_faults', {});
    const box = document.getElementById('open-faults');
    if (box && faults.length) box.innerHTML = section('averias', L.openFaults, `<ul class="list">${faults.map((f) => `<li><button type="button" class="row" data-do="go" data-kind="item" data-id="${esc(f.item_id)}"><span class="noimg">${icon('broken')}</span><div><strong>${esc(f.title)}</strong><span>${esc(f.item)}</span></div></button></li>`).join('')}</ul>`);
  } catch { /* la lista es un extra */ }
}
const hitRow = (h, act) => `<li><button type="button" class="row" data-do="${act}" data-kind="${h.kind}" data-id="${esc(h.id)}" data-name="${esc(h.name)}">${h.photo ? `<img src="${esc(h.photo)}" alt="">` : `<span class="noimg">${icon(h.kind === 'item' ? 'box' : 'drawer')}</span>`}<div><strong>${esc(h.name)}</strong><span>${esc(h.where || '')}</span></div></button></li>`;
let finding = 0;
async function find(input) {
  const what = input.dataset.find, q = input.value.trim(), turn = ++finding;
  if (what === 'places') draft.place = null;
  const r = q.length > 1 ? await api(`/api/t/find?q=${encodeURIComponent(q)}`).catch(() => null) : { things: [], places: [] };
  if (!r || turn !== finding) return;
  if (what === 'places') {
    document.getElementById('places').innerHTML = r.places.map((p) => `<option value="${esc(p.where)}">`).join('');
    draft.place = r.places.find((p) => p.where === q || p.name.toLowerCase() === q.toLowerCase()) || null;
    return;
  }
  const rows = [...r.things, ...r.places];
  document.getElementById(what === 'home' ? 'hits' : what === 'move' ? 'move-hits' : 'assign-hits').innerHTML = rows.length
    ? `<ul class="list">${(what === 'move' ? r.places : rows).map((h) => hitRow(h, { home: 'go', move: 'move-to', assign: 'assign' }[what])).join('')}</ul>` : q.length > 1 ? `<p class="muted">${L.nothing}</p>` : '';
}

function draw() {
  document.title = seen.name || L.blank;
  drawStrip();
  (seen.kind === 'item' ? drawItem : seen.kind === 'blank' ? drawBlank : drawPlace)(seen);
  if (location.hash === '#averia') document.getElementById('averia')?.scrollIntoView();
}
const again = () => go(seen.code, { push: false, arrive: false });

// ------------------------------------------------------------------ hojas que suben desde abajo
let opener = null;
function openSheet(title, body) {
  document.getElementById('toast').hidden = true;
  opener = document.activeElement;
  sheet.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2><button type="button" data-do="close-sheet" aria-label="${L.close}">${icon('close')}</button></header>${body}</div>`;
  sheet.hidden = false;
  document.body.classList.add('covered');
  sheet.querySelector('input,textarea,button.primary')?.focus();
}
function closeSheet() { if (sheet.hidden) return; sheet.hidden = true; sheet.innerHTML = ''; document.body.classList.remove('covered'); opener?.isConnected && opener.focus(); }
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });

async function repairSheet(fault) {
  const f = seen.faults.find((x) => x.id === fault);
  openSheet(f ? f.title : L.searchParts, `<div id="repair"><p class="muted">${L.loading}</p></div>`);
  const mine = seen.parts.length ? `<ul class="list">${seen.parts.map((p) => partRow(p, fault || 'none')).join('')}</ul>` : '';
  document.getElementById('repair').innerHTML = `${mine}<div id="made">${makeForm(fault)}</div><h3>${L.inVulcan}</h3><form data-form="parts" class="find" data-fault="${fault || ''}"><input type="search" name="q" value="${esc(f && !seen.parts.length ? f.title : [seen.card.brand, seen.card.model].filter(Boolean).join(' ') || seen.name)}" aria-label="${L.search}"><button type="submit" aria-label="${L.search}">${icon('search')}</button></form><div id="part-hits"></div>`;
  if (!seen.parts.length) sheet.querySelector('form[data-form=parts]').requestSubmit();
}
// ---- una pieza que todavía no existe: Vulcan la dibuja con lo que se le dice o con una foto
let shot = '';
const makeForm = (fault) => `<h3>${L.makeIt}</h3><form data-form="design" data-fault="${fault || ''}"><label>${L.sayPart}<input name="text" maxlength="500" autocomplete="off" placeholder="${L.sayExample}"></label><div id="shot"></div><div class="actions">${button('design-photo', L.byPhoto, 'camera')}<button type="submit" class="design primary">${L.design}</button></div></form>`;
const answer = (q) => {
  const [f] = q.fields, name = (x) => esc(lang === 'en' ? x.en : x.es);
  if (q.fields.length === 1 && (f.kind === 'choice' || f.kind === 'bool')) return `<div class="picks">${(f.options || [{ value: true, es: L.yes, en: L.yes }, { value: false, es: L.no, en: L.no }]).map((o) => `<button type="button" data-do="answer" data-name="${f.name}" data-value="${esc(JSON.stringify(o.value))}">${name(o)}</button>`).join('')}</div>`;
  return `<div class="measures">${q.fields.map((x) => `<label>${q.fields.length > 1 ? name(x) : ''}<input name="${x.name}" inputmode="decimal" autocomplete="off" placeholder="${x.now ?? ''}" aria-label="${name(x)}"></label>`).join('')}<button type="submit">${L.setIt}</button></div>`;
};
async function design(args, fault) {
  const box = document.getElementById('made');
  box.innerHTML = `<p class="muted" role="status">${L.measuring}</p>`;
  let r;
  try { r = await call('home_item_parts', { action: 'design', item: seen.id, ...(fault ? { fault } : {}), ...args }); } catch (e) { r = { ok: false, message: e.message }; }
  if (!box.isConnected) return;
  if (!r.ok) {
    box.innerHTML = makeForm(fault) + `<p class="bad" role="alert">${esc({ app_down: L.vulcanDown, hub_down: L.vulcanDown }[r.reason] || r.message)}</p>`;
    if (args.text) box.querySelector('input[name=text]').value = args.text;
    return;
  }
  const q = r.questions[0], p = r.part || { name: r.piece.title };
  box.innerHTML = `<h3>${r.part ? L.designed : esc(r.piece.title)}</h3>${p.thumb ? `<img class="made-picture" src="${p.thumb}" alt="${esc(r.piece.title)}">` : ''}<ul class="list">${r.part ? partRow({ ...p, thumb: '', label: r.piece.title }, fault || 'none') : ''}</ul>${r.part ? '' : `<p class="muted">${esc(r.message)}</p>`}${r.reference ? `<p class="muted small">${esc(L.measuredWith(L.references[r.reference] || r.reference))}</p>` : ''}${q ? `<form data-form="answer" data-piece="${r.piece.id}" data-fault="${fault || ''}"><p>${esc(lang === 'en' ? q.en : q.es)}</p>${answer(q)}</form>` : ''}${button('design-again', L.otherPart, '', '', `data-fault="${fault || ''}"`)}`;
  if (r.part && !seen.parts.some((x) => x.ref === p.ref)) seen.parts.push({ ...p, label: r.piece.title });
  if (r.part) document.querySelectorAll('#part-hits > .muted').forEach((x) => x.remove());   // "library off" and the like, no longer true
}

// ------------------------------------------------------------------ lo que hace cada botón
const acts = {
  read: () => read(),
  stop() { session.set(null); if (seen) draw(); },
  'close-sheet': closeSheet,
  'close-viewer'() { viewer.hidden = true; viewer.innerHTML = ''; },
  retry: again,
  place: (b) => goTo(b.dataset.kind, b.dataset.id),
  go: (b) => (b.dataset.code ? go(b.dataset.code) : goTo(b.dataset.kind, b.dataset.id)),
  async done(b) {
    const id = b.dataset.id;
    await call('maintenance_done', { task: id });
    await again();
    toast(L.markedDone, { action: L.undo, run: async () => { await call('maintenance_undo', { task: id }); again(); } });
  },
  broken() {
    const known = [...new Set([...seen.parts.map((p) => p.label || p.name), ...seen.consumables.map((c) => c.name)].filter(Boolean))].slice(0, 6);
    openSheet(L.broken, `<form data-form="broken"><label>${L.whatBroke}<input name="title" required maxlength="160" autocomplete="off"></label>${known.length ? `<div class="picks">${known.map((k) => `<button type="button" data-do="pick" data-value="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : ''}<label>${L.note}<textarea name="note" rows="2"></textarea></label><button type="submit" class="primary wide">${L.openFault}</button></form>`);
  },
  pick(b) { const i = sheet.querySelector('input[name=title]'); i.value = b.dataset.value; i.focus(); },
  repair: (b) => repairSheet(b.dataset.id),
  async 'design-photo'() {
    const photo = await pickPhoto(), box = document.getElementById('shot');
    if (!photo || !box) return;
    shot = photo;
    box.innerHTML = `<img src="${photo}" alt=""><p class="muted small">${L.photoHelp}</p><label>${L.beside}<select name="reference">${Object.entries(L.references).map(([id, text]) => `<option value="${id}">${text}</option>`).join('')}</select></label><label>${L.thickness}<input name="thick" inputmode="decimal" autocomplete="off" placeholder="4"></label><label class="check"><input type="checkbox" name="broken">${L.missingSide}</label><label class="whole">${L.wholeLength}<input name="whole" inputmode="decimal" autocomplete="off"></label>`;
  },
  'design-again'(b) { shot = ''; document.getElementById('made').innerHTML = makeForm(b.dataset.fault); },
  answer(b) { const f = b.closest('form'); return design({ piece: f.dataset.piece, params: { [b.dataset.name]: JSON.parse(b.dataset.value) } }, f.dataset.fault); },
  parts: () => repairSheet(''),
  async print(b) {
    const fault = b.dataset.fault === 'none' ? '' : b.dataset.fault;
    const r = await call('home_item_parts', { action: 'print', item: seen.id, part: b.dataset.ref, ...(fault ? { fault } : {}) });
    if (!r.ok) throw new Error({ app_down: L.vulcanDown, hub_down: L.vulcanDown, library_off: L.vulcanOff, no_slicer: L.noSlicer }[r.reason] || r.message);
    closeSheet(); await again();
    toast(r.opened === false ? L.prepared : L.sentToSlicer(r.slicer_name || ''));
  },
  async link(b) {
    const label = seen.faults.find((f) => f.id === b.dataset.fault)?.title || b.dataset.name;
    await call('home_item_parts', { action: 'link', item: seen.id, part: b.dataset.ref, label });
    closeSheet(); await again(); toast(L.linked);
  },
  order(b) {
    const f = seen.faults.find((x) => x.id === b.dataset.id);
    openSheet(L.order, `<form data-form="order" data-fault="${f.id}"><label>${L.whatToOrder}<input name="part" value="${esc(f.title)}" required maxlength="120"></label><p class="muted">${L.orderHelp}</p><button type="submit" class="primary wide">${L.addToList}</button></form>`);
  },
  fix(b) { openSheet(L.fixed, `<form data-form="fix" data-fault="${b.dataset.id}"><label>${L.howFixed}<input name="resolution" maxlength="300" autocomplete="off"></label><button type="submit" class="primary wide">${L.closeFault}</button></form>`); },
  move() { openSheet(L.store, `${button('move-read', L.readPlace, 'scan', 'primary wide')}<form data-form="move" class="find"><input type="search" name="q" placeholder="${L.wherePlaceholder}" aria-label="${L.wherePlaceholder}" data-find="move"><button type="submit" aria-label="${L.search}">${icon('search')}</button></form><div id="move-hits"></div>${seen.place.length > 1 ? button('loose', L.takeOut, 'out', 'wide') : ''}`); },
  async 'move-read'() {
    const item = seen;
    closeSheet();
    openReader({ title: L.readPlace, async onCode(code) {
      const place = await api(`/api/t/${encodeURIComponent(code)}`);
      if (place.kind !== 'container' && place.kind !== 'room') throw new Error(L.notAPlace);
      await moveTo(item, place.id, place.name);
      return true;
    } });
  },
  'move-to': (b) => { closeSheet(); return moveTo(seen, b.dataset.id, b.dataset.name); },
  async loose() { closeSheet(); const m = (await call('home_scan_move', { codes: [seen.code], out: true })).moved[0]; await again(); notice(m, { out: true }); },
  'put-in'() { session.set({ id: seen.id, name: seen.name, kind: seen.kind }); draw(); read(); },
  'take-out'() { session.set({ out: true, id: seen.id, name: seen.name }); draw(); read(); },
  photos() { looks.openPicker(openSheet, seen); },
  'one-photo': () => looks.onePhoto(),
  'drop-photo': (b) => looks.dropPhoto(Number(b.dataset.n)),
  async look() { await looks.send(seen, lang); closeSheet(); await looks.load(seen, (v => () => seen === v)(seen)); document.getElementById('fotos')?.scrollIntoView({ block: 'start' }); },
  async 'look-again'() { await looks.again(); await looks.load(seen, (v => () => seen === v)(seen)); },
  async 'look-forget'() { await looks.forget(); await looks.load(seen, (v => () => seen === v)(seen)); },
  async photo() {
    const photo = await pickPhoto();
    if (!photo) return;
    await api('/api/t/photo', { item: seen.id, photo });
    await again();
  },
  async 'draft-photo'() { draft.photo = await pickPhoto() || draft.photo; document.getElementById('draft').innerHTML = draft.photo ? `<img src="${draft.photo}" alt="">` : ''; },
  async assign(b) { await call('home_labels', { action: 'assign', code: seen.code, targets: [`${b.dataset.kind}:${b.dataset.id}`] }); await again(); toast(L.assigned(b.dataset.name)); },
  paper: (b) => openPage(b.dataset.doc, 1),
  'open-page': (b) => openPage(b.dataset.doc, Number(b.dataset.page), b.dataset.label || ''),
  turn: (b) => openPage(b.dataset.doc, Number(b.dataset.page)),
  async mark(b) {
    const r = await call('home_manual_pages', { action: 'save', item: seen.id, doc: b.dataset.doc, page: Number(b.dataset.page), label: b.dataset.label || '' });
    seen.pages = r.pages; openPage(b.dataset.doc, Number(b.dataset.page), b.dataset.label); drawManual(seen); toast(L.marked);
  },
  async unmark(b) { const r = await call('home_manual_pages', { action: 'remove', mark: b.dataset.mark }); seen.pages = r.pages; openPage(b.dataset.doc, Number(b.dataset.page), ' '); drawManual(seen); },
};
async function moveTo(item, id, name) {
  const m = (await call('home_scan_move', { codes: [item.code], into: id })).moved[0];
  await go(item.code, { push: false, arrive: false });
  notice(m, { name });
}
function read() {
  const s = session.get();
  openReader(s ? {
    title: s.out ? L.takingOut : L.puttingIn(s.name), keep: true,
    async onCode(code) {
      const now = session.get() || s;
      let v = null;
      try { v = await api(`/api/t/${encodeURIComponent(code)}`); } catch (e) { throw new Error(e.code === 'unknown_label' ? L.unknown : e.message); }
      if (v.kind === 'blank') { go(v.code); return true; }
      if (v.kind !== 'item') {
        if (now.out) throw new Error(L.readThings);
        session.set({ ...now, id: v.id, name: v.name, kind: v.kind });
        return { title: L.puttingIn(v.name), line: L.nowInto(v.name) };
      }
      const m = await moveOne(v.code);
      return { line: now.out ? L.takenOut(m.name) : m.changed ? L.putIn(m.name, now.name) : L.alreadyIn(m.name, now.name), undo: m.changed ? () => undoMove(m) : null };
    },
    onClose: () => { if (seen) again(); },
  } : { title: L.read, async onCode(code) { await go(code); return true; } });
}

const forms = {
  async look(f) { const n = await looks.decide(f); await again(); toast(n ? L.keptHere(n) : L.nothingKept); },
  find: (f) => find(f.elements.q), assign: (f) => find(f.elements.q), move: (f) => find(f.elements.q),
  manual: (f) => searchManual(f.elements.q.value.trim()),
  async broken(f) {
    const r = await call('home_faults', { action: 'open', item: seen.id, title: f.elements.title.value, note: f.elements.note.value });
    closeSheet(); await again(); repairSheet(r.fault.id);
  },
  async order(f) {
    const r = await call('home_faults', { action: 'order', fault: f.dataset.fault, part: f.elements.part.value });
    if (!r.ok) throw new Error(L.listDown);
    closeSheet(); await again(); toast(L.ordered);
  },
  async design(f) {
    const mm = (name) => Number(String(f.elements[name]?.value || '').replace(',', '.')), text = f.elements.text.value.trim(), thick = mm('thick'), whole = mm('whole');
    if (!text && !shot) { f.elements.text.focus(); return; }
    const args = shot ? { photo: shot, reference: f.elements.reference?.value || 'auto', broken: Boolean(f.elements.broken?.checked), ...(f.elements.broken?.checked && whole > 0 ? { whole } : {}), ...(thick > 0 ? { thick } : {}), ...(text ? { label: text } : {}) } : { text };
    shot = '';
    await design(args, f.dataset.fault);
  },
  async answer(f) {
    const params = {};
    for (const i of f.querySelectorAll('input')) { const v = Number(i.value.replace(',', '.')); if (i.value.trim() && Number.isFinite(v)) params[i.name] = v; }
    if (Object.keys(params).length) await design({ piece: f.dataset.piece, params }, f.dataset.fault);
  },
  async fix(f) { await call('home_faults', { action: 'fix', fault: f.dataset.fault, resolution: f.elements.resolution.value }); closeSheet(); await again(); toast(L.faultClosed); },
  async parts(f) {
    const box = document.getElementById('part-hits'), known = new Set(seen.parts.map((p) => p.ref));
    box.innerHTML = `<p class="muted">${L.loading}</p>`;
    const r = await call('home_item_parts', { action: 'search', item: seen.id, query: f.elements.q.value.trim() });
    const rows = r.models.filter((m) => !known.has(m.ref));
    box.innerHTML = !r.ok ? `<p class="muted">${r.reason === 'library_off' ? L.vulcanOff : L.vulcanDown}</p>` : !rows.length ? `<p class="muted">${L.noModels}</p>`
      : `<ul class="list">${rows.map((m) => `<li class="row"><span class="noimg">${icon('cube')}</span><div><strong>${esc(m.name)}</strong><span>${m.size_mm ? m.size_mm.map((v) => num(Math.round(v))).join(' × ') + ' mm' : ''}</span></div>${button('link', L.isThis, 'check', '', `data-ref="${esc(m.ref)}" data-name="${esc(m.name)}" data-fault="${f.dataset.fault}"`)}</li>`).join('')}</ul>`;
  },
  async new(f) {
    const where = f.elements.where.value.trim();
    seen = await api('/api/t/new', { code: seen.code, name: f.elements.name.value.trim(), location: draft.place?.id || where, ...(draft.photo ? { photo: draft.photo } : {}) });
    draw();
  },
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-do]');
  if (!b || !acts[b.dataset.do]) return;
  e.preventDefault();
  if (b.dataset.busy) return;
  b.dataset.busy = '1';
  try { await acts[b.dataset.do](b); } catch (err) { toast(err.offline ? L.offline : err.message, { bad: true }); } finally { delete b.dataset.busy; }
});
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, send = f.querySelector('[type=submit]');
  if (send.disabled) return;
  send.disabled = true;
  try { await forms[f.dataset.form]?.(f); } catch (err) { toast(err.offline ? L.offline : err.message, { bad: true }); } finally { send.disabled = false; }
});
let typing = 0;
document.addEventListener('input', (e) => { if (e.target.dataset?.find) { clearTimeout(typing); typing = setTimeout(() => find(e.target), 220); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!viewer.hidden) acts['close-viewer'](); else closeSheet(); } });

document.documentElement.lang = lang;
drawStrip();
go(codeIn(location.pathname), { push: false, arrive: (performance.getEntriesByType('navigation')[0]?.type || 'navigate') === 'navigate' });
export { readPhoto };
