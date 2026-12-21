// La página de las colecciones: el álbum en su orden, con lo que falta en su hueco, la lista densa y la ficha de cada pieza.
import { X, cash, day, lang, num } from './words.js';
import { ask, confirm, dialog, esc, fold, icon, menu, oops, photoUrl, toast, tool } from './ui.js';
import { drawPiece } from './piece.js';
import * as Put from './put.js';

const KEY = 'homehoard.collections.';
const keep = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(KEY + k) || 'null'); localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } return null; };
const $ = (id) => document.getElementById(id);
const phone = matchMedia('(max-width:760px)');
const RATIO = { card: 63 / 88, book: 2 / 3, game: 5 / 7, square: 1, coin: 1, disc: 1 };

export const S = { list: [], places: [], phone: '', full: true, c: null, byId: new Map(), series: '', show: 'every', view: keep('view') === 'list' ? 'list' : 'album', q: '', sel: '', side: 'piece', size: Number(keep('size')) || 88, sort: '', lit: null };

document.documentElement.lang = lang;
document.title = X.title;
$('app').innerHTML = `<div class="h-app" id="marco"><header class="h-barra h-arriba">
  <button type="button" class="h-btn h-btn-0 h-btn-i movil" data-do="series" aria-label="${X.allSeries}">${icon('menu')}</button><a class="h-btn h-btn-0 h-btn-i" href="/" aria-label="${X.home}" title="${X.home}">${icon('back')}</a><i class="h-canal"></i><b class="h-crece h-corta" id="titulo">${X.title}</b>
  <button type="button" class="h-btn h-btn-0 h-btn-i" data-do="undo" id="undo" aria-label="${X.undo}" title="${X.undo}" disabled>${icon('undo')}</button><button type="button" class="h-btn h-btn-0 h-btn-i" data-do="phone" aria-label="${X.phone}" title="${X.phone}">${icon('phone')}</button></header>
<aside class="h-lateral h-panel" id="lateral"><form id="ask" autocomplete="off"><label class="h-sub" for="ask-text">${X.haveIt}</label><div class="junto"><input class="h-campo" id="ask-text" type="search" enterkeyhint="search" placeholder="${X.haveItHint}"><button type="button" class="h-btn h-btn-i" data-do="ask-scan" aria-label="${X.scan}" title="${X.scan}">${icon('code')}</button></div><div id="answer" role="status"></div></form><nav id="where"></nav></aside>
<main class="h-centro"><div class="h-herr" id="tools"></div><div class="h-aviso" id="offer" hidden></div><div class="h-rueda" id="wheel"><div id="agent"></div><div id="album"></div></div></main>
<aside class="h-inspector h-panel" id="side"></aside><footer class="h-estado h-barra h-abajo" id="status"></footer>
<nav class="abajo h-barra" id="tabs"><button type="button" data-do="tab-album">${icon('book')}${X.album}</button><button type="button" data-do="tab-ask">${icon('search')}${X.haveIt}</button><button type="button" data-do="put">${icon('plus')}${X.put}</button></nav></div>`;

// ------------------------------------------------------------------ datos
export const piece = (id) => S.byId.get(id);
export const seriesOf = (p) => S.c.series.find((s) => s.id === p.series);
export const cur = () => S.c?.currency || 'EUR';
export const full = (p) => [seriesOf(p)?.code || seriesOf(p)?.name, p.number, p.name, p.variant && `(${p.variant})`].filter(Boolean).join(' ');
const filled = (p) => p.copies.length > 0 || p.other;

function take(c) {
  S.c = c;
  S.byId = new Map(c.pieces.map((p) => [p.id, p]));
  if (S.sel && !S.byId.has(S.sel)) S.sel = '';
  if (S.series && !c.series.some((s) => s.id === S.series)) S.series = '';
  const at = S.list.findIndex((x) => x.id === c.id), head = Object.fromEntries(Object.entries(c).filter(([k]) => !['pieces', 'series', 'lots', 'changes'].includes(k)));
  if (at >= 0) S.list[at] = head; else S.list.unshift(head);
}
export async function reload(id = S.c?.id) {
  if (id) take(await ask(`/api/collecting/${encodeURIComponent(id)}`));
  draw();
}
async function start(id) {
  const all = await ask('/api/collecting');
  Object.assign(S, { list: all.collections, places: all.places, phone: all.phone, full: all.full });
  const want = S.list.find((c) => c.id === id) || S.list.find((c) => c.id === keep('last')) || S.list[0];
  if (want) take(await ask(`/api/collecting/${want.id}`)); else { S.c = null; S.byId = new Map(); }
  draw();
}
export async function go(id) { S.series = ''; S.show = 'every'; S.q = ''; S.sel = ''; S.lit = null; S.sort = ''; await reload(id); $('wheel').scrollTop = 0; address(); }

/** Hace algo y lo cuenta, con Deshacer. */
export async function act(name, args, say = X.saved) {
  try {
    const r = await tool(name, { collection: S.c.id, ...args });
    await reload();
    toast(typeof say === 'function' ? say(r) : say, r.change ? { action: X.undo, run: () => undo(r.change) } : {});
    return r;
  } catch (e) { oops(e); return null; }
}
export async function undo(change) {
  const r = await tool('collection_undo', change ? { change } : { collection: S.c.id });
  if (r.collection) await reload(r.collection.id); else await start();
  toast(X.undone);
}

// ------------------------------------------------------------------ qué se ve
const words = () => fold(S.q).split(/\s+/).filter(Boolean);
function visible() {
  const w = words();
  return S.c.pieces.filter((p) => (!S.series || p.series === S.series) && (!S.lit || S.lit.has(p.id))
    && (S.show === 'every' || (S.show === 'missing' ? p.wanted && !filled(p) : S.show === 'repeated' ? p.copies.length > 1 : p.watch))
    && (!w.length || w.every((x) => fold(`${p.number} ${p.name} ${p.variant || ''} ${p.rarity || ''} ${seriesOf(p)?.code || ''} ${p.copies.map((c) => `${c.grade || ''} ${c.place_name || ''} ${c.note || ''}`).join(' ')}`).includes(x))));
}
const counts = () => { const rows = S.c.pieces.filter((p) => !S.series || p.series === S.series), pr = S.series ? S.c.series.find((s) => s.id === S.series).progress : S.c.progress; return { every: rows.length, missing: pr.missing, repeated: pr.repeated, watched: rows.filter((p) => p.watch).length }; };

export function draw() {
  drawWhere(); drawTools(); drawAgent(); drawPieces(); drawSide(); drawStatus();
  $('titulo').textContent = S.c?.name || X.title;
  document.title = S.c ? `${S.c.name}, ${X.title.toLowerCase()}` : X.title;
  const last = S.c?.changes.find((c) => !c.undone);
  $('undo').disabled = !last;
  $('undo').title = last ? `${X.undo}: ${X.change[last.what] || last.what}` : X.undo;
}

function drawWhere() {
  $('ask').hidden = !S.list.length;
  $('where').innerHTML = S.list.map((c) => {
    const here = c.id === S.c?.id;
    return `<button type="button" class="h-fila col" data-go="${c.id}" ${here && !S.series ? 'aria-current="true"' : ''} data-hoard-thing="${esc(c.uri)}" data-hoard-type="table" data-hoard-title="${esc(c.name)}"><span class="h-crece">${esc(c.name)}</span><small>${esc(X.of(c.progress.have, c.progress.total))}</small></button>`
      + (here ? S.c.series.map((s) => `<button type="button" class="h-fila ser" data-series="${s.id}" ${S.series === s.id ? 'aria-current="true"' : ''} title="${esc(X.of(s.progress.have, s.progress.total))}"><span class="h-crece">${esc(s.name)}</span><small>${s.progress.total && !s.progress.missing ? icon('check') : num(s.progress.missing)}</small><i class="nivel" style="--v:${s.progress.total ? s.progress.have / s.progress.total : 0}"></i></button>`).join('') : '');
  }).join('') + `<button type="button" class="h-fila nueva" data-do="new"><span class="h-crece">${X.newCollection}</span></button>`;
}

function drawTools() {
  if (!S.c) { $('tools').innerHTML = ''; $('tools').hidden = true; return; }
  $('tools').hidden = false;
  const n = counts(), focused = document.activeElement?.id === 'q', seg = (k, on, text, title = '') => `<button type="button" data-${k} aria-pressed="${on}" ${title ? `title="${esc(title)}"` : ''}>${text}</button>`;
  const html = `<input class="h-campo" id="q" type="search" placeholder="${X.find}" aria-label="${X.find}" value="${esc(S.q)}">
    <div class="h-seg ver" role="group" aria-label="${X.album}">${seg('view="album"', S.view === 'album', X.album)}${seg('view="list"', S.view === 'list', X.list)}</div>
    <div class="h-seg que" role="group" aria-label="${X.pieces(2)}">${['every', 'missing', 'repeated', 'watched'].map((k) => seg(`show="${k}"`, S.show === k, `${X[k]} <small>${num(n[k])}</small>`)).join('')}</div>
    <span class="h-crece"></span><button type="button" class="h-btn ${S.side === 'put' ? '' : 'h-btn-1'} poner" data-do="put" aria-pressed="${S.side === 'put'}">${X.put}</button><button type="button" class="h-btn h-btn-0 h-btn-i" data-do="more" aria-label="${X.more}" title="${X.more}">${icon('more')}</button>`;
  $('tools').innerHTML = html;
  if (focused) { const q = $('q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  drawOffer();
}
/** Lo que se hace con lo que se está viendo: buscar lo que falta, cambiar o vender lo repetido. */
function drawOffer() {
  const box = $('offer'), rows = S.c && !S.lit && S.show !== 'every' ? counts()[S.show] : 0, small = (act_, text, one) => `<button type="button" class="h-btn ${one ? '' : 'h-btn-0'} h-btn-s" data-do="${act_}">${text}</button>`;
  box.hidden = !(S.lit || (rows && S.show !== 'watched'));
  if (S.lit) box.innerHTML = `<span class="h-crece">${esc(X.pieces(S.lit.size))}</span>${small('clear', X.clear)}`;
  else if (S.show === 'missing') box.innerHTML = `<span class="h-crece">${esc(X.left(rows))}</span>${small('copyList', X.copyList)}${small('look', X.lookSeries, 1)}`;
  else if (S.show === 'repeated') box.innerHTML = `<span class="h-crece">${esc(X.rep(rows))}</span>${small('copyList', X.copyList)}${small('trade', X.trade)}${S.full ? small('sell', X.sellAll, 1) : ''}`;
}

// ------------------------------------------------------------------ lo que propone un agente: la lista arriba, y en su hueco lo que metería
let watchedUri = '', letGo = null;
export const proposed = new Map();
async function drawAgent() {
  const uri = S.c?.uri || '';
  if (uri === watchedUri) return;
  watchedUri = uri; letGo?.(); letGo = null; proposed.clear();
  $('agent').innerHTML = uri ? `<hoard-proposal brief uri="${esc(uri)}"></hoard-proposal>` : '';
  if (!uri) return;
  await import('/api/family/proposals.js').catch(() => null);
  const store = window.hoardProposals?.store(uri);
  if (!store || uri !== watchedUri) return;
  const mark = () => {
    const before = [...proposed].join();
    proposed.clear();
    for (const c of store.changes || []) {
      if (c.status !== 'pending') continue;
      const [table, id] = String(c.path || '').split('/');
      const target = table === 'pieces' ? id : table === 'copies' ? c.after?.pieza_id || S.c.pieces.find((p) => p.copies.some((x) => x.id === id))?.id : '';
      if (target) proposed.set(target, (proposed.get(target) || 0) + (table === 'copies' && c.op === 'insert' ? 1 : 0));
    }
    if ([...proposed].join() !== before) repaint();
  };
  letGo = store.subscribe(mark); mark();
}
document.addEventListener('hoard-proposal-select', (e) => {
  const c = e.detail?.change || e.detail, [table, id] = String(c?.path || '').split('/');
  const target = table === 'pieces' ? id : c?.after?.pieza_id || S.c?.pieces.find((p) => p.copies.some((x) => x.id === id))?.id;
  if (target && S.byId.has(target)) open(target, { scroll: true, panel: false });
});

// ------------------------------------------------------------------ el álbum
export const short = (p) => (p.number || '').split('/')[0].trim();
export const paper = (p) => `<span class="papel"><b>${esc(short(p))}</b><span>${esc(p.name || '')}</span>${p.variant ? `<small>${esc(p.variant)}</small>` : ''}</span>`;
export function pocket(p, { pending = 0, thing = true } = {}) {
  const have = p.copies.length, photo = p.copies.find((c) => c.photo)?.photo, offer = p.watch?.offer;
  const state = have ? 'tengo' : p.other ? 'otra' : 'falta';
  const label = `${full(p)}. ${have ? X.youHave(have) : p.other ? X.otherVersion : X.youMiss}`;
  return `<button type="button" class="hueco ${state}${have > 1 ? ' varias' : ''}${pending ? ' pend' : ''}${p.wanted ? '' : ' fuera'}" data-p="${p.id}" ${thing ? `data-hoard-thing="hoard://homehoard/piece/${p.id}" data-hoard-type="item" data-hoard-title="${esc(full(p))}"` : ''} aria-selected="${S.sel === p.id}" aria-label="${esc(label)}" title="${esc(label)}">
    ${have && photo ? `<img loading="lazy" decoding="async" alt="" src="${photoUrl(photo)}"><span class="num">${esc(short(p) || p.name)}</span>` : paper(p)}
    ${have > 1 ? `<span class="veces">×${have}</span>` : ''}${pending ? `<span class="mas">+${pending}</span>` : proposed.has(p.id) ? `<span class="mas agente">${proposed.get(p.id) ? `+${proposed.get(p.id)}` : icon('edit')}</span>` : ''}${!have && offer ? `<span class="oferta" ${p.watch.state === 'found' ? '' : 'data-cara'}>${esc(cash(offer.cents, offer.currency))}</span>` : !have && p.watch ? `<span class="ojo">${icon('eye')}</span>` : ''}</button>`;
}
const drawn = new Map();        // lo que ya está pintado, para no rehacer mil huecos por uno
function drawPieces() {
  const box = $('album'), wheel = $('wheel');
  wheel.onscroll = null;
  if (!S.c) {
    drawn.clear();
    box.className = '';
    box.innerHTML = `<div class="h-vacio"><b>${X.none}</b><div class="junto"><button type="button" class="h-btn h-btn-1" data-do="import">${X.importList}</button><button type="button" class="h-btn" data-do="new">${X.byHand}</button></div></div>`;
    return;
  }
  const rows = visible();
  if (!rows.length) {
    drawn.clear();
    const plain = !S.q && !S.lit;
    box.className = '';
    box.innerHTML = `<div class="h-vacio"><b>${plain && S.show === 'missing' ? X.nothingMissing : plain && S.show === 'repeated' ? X.nothingRepeated : plain && S.show === 'watched' ? X.nothingWatched : S.c.pieces.length ? X.nothing : X.emptyPut}</b>${S.c.pieces.length ? `<button type="button" class="h-btn" data-do="clear">${X.clear}</button>` : `<div class="junto"><button type="button" class="h-btn" data-do="import">${X.importList}</button><button type="button" class="h-btn" data-do="edit">${X.addSeries}</button></div>`}</div>`;
    return;
  }
  if (S.view === 'list') { drawn.clear(); drawList(rows); return; }
  const w = phone.matches ? Math.min(S.size, 96) : S.size, ratio = RATIO[S.c.shape] || RATIO.card, h = w / ratio, gap = w < 70 ? 6 : 9;
  box.className = `album ${S.c.shape}`;
  box.style.setProperty('--w', `${w}px`); box.style.setProperty('--r', ratio); box.style.setProperty('--hueco', `${gap}px`);
  const cols = Math.max(1, Math.floor((wheel.clientWidth - 32 + gap) / (w + gap))), pending = Put.pending();
  const groups = S.c.series.map((s) => [s, rows.filter((p) => p.series === s.id)]).filter(([, r]) => r.length);
  const seen = new Set(groups.map(([s]) => s.id));
  for (const sec of [...box.children]) if (!seen.has(sec.dataset.s)) sec.remove();
  for (const id of [...drawn.keys()]) if (!S.byId.has(id)) drawn.delete(id);
  let prev = null;
  for (const [s, mine] of groups) {
    let sec = box.querySelector(`:scope>[data-s="${s.id}"]`);
    if (!sec) { sec = document.createElement('section'); sec.dataset.s = s.id; sec.innerHTML = '<h2></h2><div class="huecos"></div>'; }
    if (prev ? prev.nextSibling !== sec : box.firstChild !== sec) box.insertBefore(sec, prev ? prev.nextSibling : box.firstChild);
    prev = sec;
    sec.style.containIntrinsicSize = `auto ${Math.ceil(mine.length / cols) * (h + gap) + 44}px`;
    const head = `<b>${esc(s.name)}</b>${s.code ? `<span>${esc(s.code)}</span>` : ''}${s.year ? `<span>${esc(s.year)}</span>` : ''}<span class="h-crece"></span><span>${s.progress.total && !s.progress.missing ? X.done : X.left(s.progress.missing)}</span><span>${X.of(s.progress.have, s.progress.total)}</span><i class="nivel" style="--v:${s.progress.total ? s.progress.have / s.progress.total : 0}"></i>`;
    if (sec.dataset.h !== head) { sec.dataset.h = head; sec.firstChild.innerHTML = head; }
    const grid = sec.lastChild, want = mine.map((p) => p.id).join();
    const marks = mine.map((p) => pocket(p, { pending: pending.get(p.id) || 0 }));
    if (grid.dataset.ids !== want) {
      grid.dataset.ids = want;
      grid.innerHTML = marks.join('');
    } else mine.forEach((p, i) => { if (drawn.get(p.id) !== marks[i]) { const t = document.createElement('template'); t.innerHTML = marks[i]; const had = grid.children[i] === document.activeElement; grid.replaceChild(t.content.firstChild, grid.children[i]); if (had) grid.children[i].focus({ preventScroll: true }); } });
    mine.forEach((p, i) => drawn.set(p.id, marks[i]));
  }
}
export const repaint = () => { if (S.view === 'album') drawPieces(); };

// ------------------------------------------------------------------ la lista
const VALUE = (p) => p.copies.reduce((t, c) => t + (c.value?.cents || 0), 0), COST = (p) => p.copies.reduce((t, c) => t + (c.cost_cents || 0), 0);
const COLUMNS = [
  ['number', X.number, (p) => `${seriesOf(p)?.code ? `<small>${esc(seriesOf(p).code)}</small> ` : ''}${esc(short(p))}`, null], ['name', X.name, (p) => esc(p.name || ''), (p) => fold(p.name)], ['variant', X.variant, (p) => esc(p.variant || ''), (p) => fold(p.variant)],
  ['rarity', X.rarity, (p) => esc(p.rarity || ''), (p) => fold(p.rarity)], ['have', X.have, (p) => p.copies.length || (p.other ? `<small>${X.otherVersion}</small>` : p.watch ? `<span class="h-ins ${p.watch.state === 'found' ? 'h-ins-on' : ''}">${p.watch.offer ? esc(cash(p.watch.offer.cents, p.watch.offer.currency)) : X.looking}</span>` : `<small>${X.youMiss}</small>`), (p) => -p.copies.length, 'h-num'],
  ['grade', X.grade, (p) => esc([...new Set(p.copies.map((c) => c.grade).filter(Boolean))].join(', ')), (p) => fold(p.copies[0]?.grade || '~')], ['where', X.where, (p) => esc([...new Set(p.copies.map((c) => [c.place_name, c.spot].filter(Boolean).join(', ')).filter(Boolean))].join('; ')), (p) => fold(p.copies[0]?.place_name || '~')],
  ['cost', X.cost, (p) => cash(COST(p) || null, cur()), (p) => -COST(p), 'h-num'], ['value', X.value, (p) => cash(VALUE(p) || null, cur()), (p) => -VALUE(p), 'h-num'],
];
function drawList(rows) {
  const cols = COLUMNS.filter(([k]) => !['variant', 'rarity', 'grade', 'where', 'cost', 'value'].includes(k) || S.c.pieces.some((p) => k in { variant: 1, rarity: 1 } ? p[k] : p.copies.some((c) => ({ grade: c.grade, where: c.place_name || c.spot, cost: c.cost_cents, value: c.value })[k])));
  const box = $('album'), wheel = $('wheel'), by = COLUMNS.find((c) => c[0] === S.sort && c[3]);
  if (by) rows = [...rows].sort((a, b) => { const x = by[3](a), y = by[3](b); return x < y ? -1 : x > y ? 1 : 0; });
  box.className = 'lista'; box.removeAttribute('style');
  box.innerHTML = `<table class="h-tabla"><thead><tr>${cols.map(([k, t, , sort, cls]) => `<th class="${cls || ''} c-${k}" ${(S.sort || 'number') === k ? 'aria-sort="ascending"' : ''}>${sort || k === 'number' ? `<button type="button" data-sort="${k}">${esc(t)}</button>` : esc(t)}</th>`).join('')}</tr></thead><tbody></tbody></table>`;
  const body = box.querySelector('tbody'), high = phone.matches ? 44 : 30;
  let shown = '';
  const paint = () => {
    const from = Math.max(0, Math.floor(wheel.scrollTop / high) - 12), to = Math.min(rows.length, from + Math.ceil(wheel.clientHeight / high) + 28), mark = `${from}-${to}`;
    if (mark === shown) return;
    shown = mark;
    body.innerHTML = `<tr class="aire" style="height:${from * high}px"></tr>${rows.slice(from, to).map((p) => `<tr data-p="${p.id}" tabindex="0" class="${filled(p) ? '' : 'falta'}" data-hoard-thing="hoard://homehoard/piece/${p.id}" data-hoard-type="item" data-hoard-title="${esc(full(p))}" aria-selected="${S.sel === p.id}">${cols.map(([k, , cell, , cls]) => `<td class="${cls || ''} c-${k}">${cell(p)}</td>`).join('')}</tr>`).join('')}<tr class="aire" style="height:${(rows.length - to) * high}px"></tr>`;
  };
  wheel.onscroll = paint;
  drawList.show = (id) => { const i = rows.findIndex((p) => p.id === id); if (i >= 0) { wheel.scrollTop = Math.max(0, i * high - wheel.clientHeight / 2); paint(); } };
  paint();
}

// ------------------------------------------------------------------ a la derecha, y abajo
export function drawSide() {
  const side = $('side'), app = $('marco');
  app.dataset.sin = S.c && (S.side === 'put' || S.byId.size) ? '' : 'inspector';
  if (!S.c) { side.innerHTML = ''; return; }
  if (S.side === 'put') { Put.show(side); return; }
  if (!S.sel && !phone.matches) S.sel = (visible()[0] || S.c.pieces[0])?.id || '';
  if (S.sel) drawPiece(side, piece(S.sel)); else side.innerHTML = '';
}
export function open(id, { scroll = false, panel = true } = {}) {
  const old = S.sel;
  S.sel = id;
  if (S.side !== 'piece') { S.side = 'piece'; drawTools(); repaint(); }
  for (const [x, on] of [[old, false], [id, true]]) for (const el of document.querySelectorAll(`#album [data-p="${x}"]`)) el.setAttribute('aria-selected', String(on));
  drawSide();
  if (panel && phone.matches) $('marco').dataset.ve = 'inspector';
  if (scroll) reveal(id);
  address();
}
export function reveal(id) {
  if (S.view === 'list') { drawList.show?.(id); return; }
  document.querySelector(`#album [data-p="${id}"]`)?.scrollIntoView({ block: 'center' });
}
export function side(which) {
  S.side = which;
  drawTools(); drawSide(); repaint();
  if (phone.matches) { if (which === 'put') $('marco').dataset.ve = 'inspector'; else delete $('marco').dataset.ve; }
}
export const away = () => { delete $('marco').dataset.ve; };

function drawStatus() {
  if (!S.c) { $('status').innerHTML = ''; return; }
  const w = S.c.worth, pr = S.series ? S.c.series.find((s) => s.id === S.series).progress : S.c.progress;
  $('status').innerHTML = `<span>${X.of(pr.have, pr.total)}</span><span>${X.copies(pr.copies)}</span>${w.costed ? `<span>${X.paid} ${cash(w.cost_cents, w.currency)}</span>` : ''}<button type="button" class="dato" data-do="value">${w.valued ? `${X.total} ${cash(w.cents, w.currency)}` : X.noValue}</button>${w.valued && w.unvalued ? `<span>${X.unvalued(w.unvalued)}</span>` : ''}<span class="h-crece"></span>${S.view === 'album' ? `<label class="medida"><span>${X.size}</span><input type="range" class="h-des" id="size" min="56" max="190" step="2" value="${S.size}" aria-label="${X.size}"></label>` : ''}`;
}

// ------------------------------------------------------------------ ¿la tengo?
let asking = 0;
export async function haveIt(text, code = '') {
  const mine = ++asking, box = $('answer');
  if (!text && !code) { box.innerHTML = ''; return; }
  try {
    const r = await tool('collection_check', code ? { code } : { text });
    if (mine !== asking) return;
    const p = r.piece, tone = { have: 'h-ins-ok', fills: 'h-ins-on', lot: 'h-ins-on' }[r.verdict] || '';
    const word = { have: X.youHave(r.copies || 1), version: X.otherVersion, fills: X.youMiss, not_wanted: X.youMiss, lot: X.lotNew(r.new?.length || 0), unknown: X.nothing }[r.verdict];
    const lots = (r.lots || []).filter((l) => l.have);
    box.innerHTML = `<div class="juicio"><span class="h-ins ${tone}">${esc(word)}</span>${r.collection && S.list.length > 1 ? `<small>${esc(r.collection.name)}</small>` : ''}</div>
      ${p ? `<button type="button" class="h-fila" data-look="${p.id}" data-col="${r.collection.id}"><span class="h-crece">${esc([p.number, p.name, p.variant].filter(Boolean).join(' '))}</span><small>${esc(p.series_name || '')}</small></button>` : ''}
      ${r.verdict === 'lot' ? `<p>${esc(X.of(r.new.length, r.total))}${r.cents_per_new ? `, ${esc(X.each(cash(r.cents_per_new, r.collection.currency)))}` : ''}</p>` : ''}
      ${lots.map((l) => `<p>${esc(X.inLot(l.name, l.have, l.total))}</p>`).join('')}${r.over_max ? `<p class="h-error">${esc(X.maxPrice)}: ${esc(cash(r.max_cents, r.collection.currency))}</p>` : ''}
      ${r.value ? `<p>${esc(X.value)} ${esc(cash(r.value.cents, r.value.currency))}, ${esc(r.value.source)}, ${esc(day(r.value.on_date))}</p>` : ''}
      ${!r.sure && r.choices?.length ? r.choices.map((q) => `<button type="button" class="h-fila" data-look="${q.id}" data-col="${r.collection.id}"><span class="h-crece">${esc([q.number, q.name, q.variant].filter(Boolean).join(' '))}</span><small>${esc(q.have ? X.youHave(q.have) : X.youMiss)}</small></button>`).join('') : ''}`;
    if (r.verdict === 'lot') { S.lit = new Set(r.new.map((q) => q.id)); if (r.collection.id !== S.c?.id) await reload(r.collection.id); else draw(); }
  } catch (e) { if (mine === asking) box.innerHTML = `<p class="h-error">${esc(e.message)}</p>`; }
}
let wait = 0;
$('ask-text').addEventListener('input', (e) => { clearTimeout(wait); if (!e.target.value.trim() && S.lit) { S.lit = null; draw(); } wait = setTimeout(() => haveIt(e.target.value.trim()), 260); });
$('ask').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(wait); haveIt($('ask-text').value.trim()); });

// ------------------------------------------------------------------ órdenes
const lists = () => import('./lists.js');
export const orders = {
  put: () => { if (S.side === 'put' && !phone.matches) { side('piece'); return; } Put.focus(); side('put'); }, clear: () => { Object.assign(S, { q: '', show: 'every', series: '', lit: null }); draw(); }, new: async () => (await lists()).edit(null), edit: async () => (await lists()).edit(S.c), import: async () => (await lists()).importing(), trade: async () => (await lists()).trading(),
  lots: async () => (await lists()).lots(), value: async () => (await lists()).worth(), undo: () => undo().catch(oops), report: () => window.open(`/colecciones/${S.c.id}/informe?lang=${lang}`, '_blank'), labels: () => { location.href = '/etiquetas'; }, newPiece: async () => (await lists()).newPiece(),
  look: async () => (await lists()).watching(), sell: async () => (await lists()).selling(), copyList: async () => (await lists()).copyList(), changes: async () => (await lists()).changes(),
  series: () => { const m = $('marco'); if (m.dataset.ve === 'lateral') delete m.dataset.ve; else m.dataset.ve = 'lateral'; }, 'tab-album': away, 'tab-ask': () => { $('marco').dataset.ve = 'lateral'; $('ask-text').focus(); },
  'ask-scan': async () => { const { scan } = await import('./scan.js'); scan({ once: true, onCode: (code) => { $('ask-text').value = code; haveIt('', code); } }); },
  phone: () => {
    const url = S.phone ? `${S.phone}/colecciones${S.c ? `/${S.c.id}` : ''}` : '';
    dialog(X.phone, `<div class="cuerpo">${url ? `<p>${X.phoneHow}</p><img class="qr" width="200" height="200" alt="QR" src="/api/collecting/qr.svg?text=${encodeURIComponent(url)}"><p class="h-sub">${esc(url)}</p>` : `<p>${X.phoneOff}</p><div class="h-pie"><a class="h-btn" href="/etiquetas">${X.labels}</a></div>`}</div>`);
  },
  more: (el) => menu(el, [[X.importList, orders.import], [X.newPiece, orders.newPiece], null, [X.lookSeries, orders.look], [X.lots, orders.lots, { after: S.c.lots.length ? num(S.c.lots.length) : '' }], [X.trade, orders.trade], [X.worth, orders.value], [X.report, orders.report], null, [X.changes, orders.changes], [X.editCollection, orders.edit]]),
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-do],[data-go],[data-series],[data-view],[data-show],[data-sort],[data-look],[data-p]');
  if (!b || b.closest('dialog,.h-menu') || b.disabled) return;
  const d = b.dataset;
  if (d.do) orders[d.do]?.(b);
  else if (d.go) { if (d.go !== S.c?.id) await go(d.go).catch(oops); else { S.series = ''; draw(); $('wheel').scrollTop = 0; address(); } if (phone.matches && S.c.series.length < 2) away(); }
  else if (d.series) { S.series = S.series === d.series ? '' : d.series; draw(); $('wheel').scrollTop = 0; away(); address(); }
  else if (d.view) { S.view = d.view; keep('view', d.view); draw(); }
  else if (d.show) { S.show = d.show; draw(); $('wheel').scrollTop = 0; address(); }
  else if (d.sort) { S.sort = d.sort === 'number' ? '' : d.sort; drawPieces(); }
  else if (d.look) { if (d.col !== S.c.id) await reload(d.col); if (!visible().some((p) => p.id === d.look)) { Object.assign(S, { q: '', show: 'every', series: '', lit: null }); draw(); } open(d.look, { scroll: true }); }
  else if (d.p && b.closest('#album')) { if (S.side === 'put' && Put.taps()) Put.tap(d.p, e.shiftKey || e.altKey ? -1 : 1); else open(d.p); }
});
$('tools').addEventListener('input', (e) => { if (e.target.id === 'q') { S.q = e.target.value; if (S.lit) { S.lit = null; drawOffer(); } drawPieces(); } });
$('status').addEventListener('input', (e) => { if (e.target.id === 'size') { S.size = Number(e.target.value); keep('size', S.size); drawPieces(); } });
addEventListener('resize', () => { if (S.c) repaint(); });
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input,textarea,select,[contenteditable]');
  if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open],.h-menu') || !S.c) return;
  const here = document.activeElement?.closest?.('#album [data-p]');
  if (/^\d$/.test(e.key)) { e.preventDefault(); Put.type(e.key); side('put'); return; }
  if (e.key === '/') { e.preventDefault(); $('q')?.focus(); return; }
  if (e.key === '+' && S.sel) { e.preventDefault(); act('collection_add', { lines: [{ piece: S.sel, quantity: 1 }] }, (r) => X.added(r.added)); return; }
  if (!/^Arrow/.test(e.key) || !(here || document.activeElement === document.body)) return;
  const all = [...document.querySelectorAll('#album [data-p]')], i = here ? all.indexOf(here) : -1;
  let to = i + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
  if (/Up|Down/.test(e.key)) {
    if (S.view === 'list') to = i + (e.key === 'ArrowDown' ? 1 : -1);
    else if (here) { const r = here.getBoundingClientRect(), dir = e.key === 'ArrowDown' ? 1 : -1; let j = i + dir; while (all[j] && !(Math.abs(all[j].offsetLeft - here.offsetLeft) < r.width / 2 && all[j].offsetTop !== here.offsetTop)) j += dir; to = all[j] ? j : i; } else to = 0;
  }
  const next = all[Math.max(0, Math.min(all.length - 1, to))];
  if (next) { e.preventDefault(); next.focus(); open(next.dataset.p, { panel: false }); }
});

function address() {
  const q = new URLSearchParams();
  if (S.sel) q.set('pieza', S.sel);
  if (S.series) q.set('serie', S.series);
  if (S.show !== 'every') q.set('ver', S.show);
  if (S.c) keep('last', S.c.id);
  history.replaceState(null, '', `/colecciones${S.c ? `/${S.c.id}` : ''}${q.size ? `?${q}` : ''}`);
}

// ------------------------------------------------------------------ los gestos de la familia y el arranque
window.hoardGestures = Object.assign(window.hoardGestures || {}, {
  open: (t) => { if (t.kind === 'piece' && S.byId.has(t.id)) { open(t.id, { scroll: true }); return true; } return false; },
  actions: (things) => {
    const mine = things.filter((t) => t.kind === 'piece' && S.byId.has(t.id)).map((t) => piece(t.id));
    const row = (id, title, run, extra = {}) => ({ id, title: { es: title, en: title }, run, ...extra });
    if (!S.c) return [];
    return mine.length ? [row('got', X.oneMore, () => act('collection_add', { lines: mine.map((p) => ({ piece: p.id, quantity: 1 })) }, (r) => X.added(r.added)), { icon: 'plus', keys: '+' }),
      ...(mine.some((p) => !p.copies.length && !p.watch) ? [row('look', X.look, async () => (await lists()).watching(mine.filter((p) => !p.copies.length)), { icon: 'eye' })] : [])]
      : [row('put', X.put, orders.put, { icon: 'plus' }), row('missing', X.missing, () => { S.show = 'missing'; draw(); }), row('trade', X.trade, orders.trade), row('import', X.importList, orders.import), row('lots', X.lots, orders.lots), row('value', X.worth, orders.value), row('edit', X.editCollection, orders.edit)];
  },
});
document.addEventListener('hoard-look', (e) => { const id = e.detail?.uri?.match(/homehoard\/piece\/([^/?#]+)/)?.[1]; if (id && S.byId.has(id)) open(id, { panel: false }); });
document.addEventListener('hoard-converted', () => { if (S.c) reload().catch(() => {}); });
document.addEventListener('hoard-proposal-applied', () => { if (S.c) reload().catch(() => {}); });
document.addEventListener('visibilitychange', async () => {        // lo que haya cambiado desde el móvil o un agente mientras no se miraba
  if (document.hidden || !S.c) return;
  const now = await ask('/api/collecting').catch(() => null), c = now?.collections.find((x) => x.id === S.c.id);
  if (c && c.rev !== S.c.rev) reload().catch(() => {});
});
const query = new URLSearchParams(location.search);
S.sel = query.get('pieza') || ''; S.series = query.get('serie') || '';
if (['missing', 'repeated', 'watched'].includes(query.get('ver'))) S.show = query.get('ver');
start(location.pathname.split('/')[2] || '').then(() => { if (query.get('pieza') && S.sel) { reveal(S.sel); if (phone.matches) $('marco').dataset.ve = 'inspector'; } if (query.has('meter')) orders.put(); if (query.get('importar')) orders.import(); }).catch(oops);
