// Meter muchas de una vez: se escriben, se tocan en el álbum, se leen de una foto o del código de barras, y se confirman de un vistazo.
import { X, num } from './words.js';
import { esc, icon, oops, toast, tool } from './ui.js';
import { S, away, open, piece, pocket, reload, repaint, seriesOf, side as show_, undo } from './app.js';
import { gradeSelect, placeList, placeRef } from './piece.js';

// `lines`: lo que devuelve la lectura del texto. `extra`: lo tocado, lo de las fotos y los códigos: {piece|code, quantity, photo, grade, text}
const P = { text: '', series: '', lines: [], extra: [], create: false, busy: false, details: { grade: '', place: '', spot: '', origin: '', acquired_on: '', cost_total: '' }, more: false };
let turn = 0, wait = 0, focusNext = false;

export const taps = () => S.side === 'put';
export const focus = () => { focusNext = true; };
export function type(digit) { P.text += (P.text && !/[\s,]$/.test(P.text) ? ', ' : '') + digit; focusNext = true; read(); }
const known = () => [...P.lines.filter((l) => l.status === 'found').map((l) => ({ ...l, id: l.pick || l.piece.id })), ...P.extra.filter((x) => x.piece).map((x) => ({ ...x, id: x.piece }))];
export function pending() {
  const out = new Map();
  if (S.side === 'put') for (const l of known()) out.set(l.id, (out.get(l.id) || 0) + l.quantity);
  return out;
}
export function tap(id, by) {
  const at = P.extra.find((x) => x.tapped && x.piece === id);
  if (at) { at.quantity += by; if (at.quantity < 1) P.extra.splice(P.extra.indexOf(at), 1); } else if (by > 0) P.extra.push({ piece: id, quantity: 1, tapped: true });
  redraw();
}
/** Lo que llega de las fotos y del lector. Lo que no se sabe qué es queda con su `code` o su `photo` esperando pieza. */
export function push(rows) { P.extra.push(...rows.map((r) => ({ quantity: 1, ...r }))); if (S.side !== 'put') show_('put'); else redraw(); }

const redraw = () => { drawLines(); repaint(); };
/** Lo escrito pasa a la lista tal como está: lo que se corrige a mano ya no lo cambia el texto. */
function settle() {
  P.extra.push(...P.lines.filter((l) => l.status === 'found' || l.pick).map((l) => ({ piece: l.pick || l.piece.id, quantity: l.quantity, ...(l.grade ? { grade: l.grade } : {}), ...(l.code ? { code: l.code } : {}) })));
  P.lines = P.lines.filter((l) => l.status !== 'found' && !l.pick);
  P.text = ''; turn += 1;
  const text = document.querySelector('.meter textarea');
  if (text) text.value = '';
}
async function read() {
  const mine = ++turn;
  if (!P.text.trim()) { P.lines = []; redraw(); return; }
  try {
    const r = await tool('collection_add', { collection: S.c.id, text: P.text, series: P.series || S.series, preview: true });
    if (mine !== turn) return;
    P.lines = r.lines;
  } catch (e) { if (mine === turn) { P.lines = []; if (e.code !== 'empty') oops(e); } }
  if (mine === turn) redraw();
}

export function show(side) {
  const d = P.details;
  delete side.dataset.p;
  side.innerHTML = `<div class="h-panel-cab"><button type="button" class="h-btn h-btn-0 h-btn-i movil" data-back aria-label="${X.back}">${icon('back')}</button><span class="h-crece">${X.put}</span><button type="button" class="h-btn h-btn-0 h-btn-i" data-shut aria-label="${X.close}">${icon('close')}</button></div>
  <form class="meter" autocomplete="off"><textarea class="h-campo" name="text" rows="2" placeholder="${X.putHint}" aria-label="${X.put}" enterkeyhint="done" spellcheck="false">${esc(P.text)}</textarea>
    <div class="junto"><select class="h-sel h-crece" name="series" aria-label="${X.series}"><option value="">${S.series ? esc(S.c.series.find((s) => s.id === S.series).name) : X.anySeries}</option>${S.c.series.map((s) => `<option value="${s.id}" ${P.series === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select><button type="button" class="h-btn h-btn-i" data-photo aria-label="${X.photoOf}" title="${X.photoOf}">${icon('camera')}</button><button type="button" class="h-btn h-btn-i" data-scan aria-label="${X.scan}" title="${X.scan}">${icon('code')}</button></div></form>
  <div class="h-rueda" id="put-lines"></div>
  <form class="detalles"><details ${P.more ? 'open' : ''}><summary>${X.details}</summary>
    <label class="h-dato"><span>${X.grade}</span>${gradeSelect('grade', d.grade)}</label><label class="h-dato"><span>${X.where}</span><input class="h-campo" name="place" list="places" value="${esc(d.place)}" placeholder="${esc(S.c.place_name || '')}"></label><label class="h-dato"><span>${X.spot}</span><input class="h-campo" name="spot" value="${esc(d.spot)}"></label>
    <label class="h-dato"><span>${X.totalCost}</span><input class="h-campo" name="cost_total" inputmode="decimal" value="${esc(d.cost_total)}"></label><label class="h-dato"><span>${X.origin}</span><input class="h-campo" name="origin" value="${esc(d.origin)}"></label><label class="h-dato"><span>${X.bought}</span><input class="h-campo" name="acquired_on" type="date" value="${esc(d.acquired_on)}"></label></details>
    <label class="crear" hidden><input type="checkbox" class="h-cas" name="create" ${P.create ? 'checked' : ''}> ${X.create}</label>
    <div class="resumen" role="status"></div><button class="h-btn h-btn-1 ancho" disabled>${X.putN(0)}</button></form>${placeList()}`;
  const text = side.querySelector('textarea');
  text.oninput = () => { P.text = text.value; clearTimeout(wait); wait = setTimeout(read, 160); };
  text.onkeydown = async (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); clearTimeout(wait); await read(); if (!open_().length) submit(); } };
  side.querySelector('[name=series]').onchange = (e) => { P.series = e.target.value; read(); };
  side.querySelector('[data-shut]').onclick = () => { show_('piece'); };
  side.querySelector('[data-back]').onclick = away;
  side.querySelector('[data-photo]').onclick = async () => (await import('./photo.js')).photos();
  side.querySelector('[data-scan]').onclick = async () => {
    const { scan } = await import('./scan.js');
    scan({ onCode: async (code) => {
      const r = await tool('collection_add', { collection: S.c.id, text: code, preview: true }), l = r.lines[0], at = P.extra.find((x) => x.code === code);
      if (at) at.quantity += 1; else P.extra.push({ code, quantity: 1, ...(l.piece ? { piece: l.piece.id } : {}) });
      redraw();
      return l.piece ? { title: [l.piece.number, l.piece.name].filter(Boolean).join(' '), note: l.have ? X.already(l.have) : X.fillsSlot, good: !l.have } : { title: code, note: X.newCode };
    } });
  };
  const details = side.querySelector('.detalles');
  details.onchange = (e) => { if (e.target.name === 'create') { P.create = e.target.checked; drawLines(); } else if (e.target.name in P.details) P.details[e.target.name] = e.target.value; };
  details.querySelector('details').ontoggle = (e) => { P.more = e.target.open; };
  details.onsubmit = (e) => { e.preventDefault(); submit(); };
  drawLines();
  if (focusNext || !matchMedia('(pointer:coarse)').matches) { focusNext = false; text.focus(); text.setSelectionRange(text.value.length, text.value.length); }
}

const open_ = () => [...P.lines.filter((l) => l.status !== 'found' && !l.pick), ...P.extra.filter((x) => !x.piece)];
const canMake = (l) => (l.status === 'unknown' && l.number && (l.series_id || S.c.series.length === 1));
const name = (p) => [p.number, p.name, p.variant].filter(Boolean).join(' ');
const pickOne = (i, list, now = '') => `<select class="h-sel" data-pick="${i}" aria-label="${X.askWhich}"><option value="">${X.askWhich}</option>${list.map((q) => `<option value="${q.id}" ${q.id === now ? 'selected' : ''}>${esc([q.series_name, name(q)].filter(Boolean).join(', '))}</option>`).join('')}</select>`;

function row(l, i) {
  const p = l.pick ? piece(l.pick) : l.piece && typeof l.piece === 'object' ? piece(l.piece.id) : l.piece ? piece(l.piece) : null, key = l.at;
  const thumb = l.photo ? `<img alt="" src="${l.photo}">` : '', del = `<button type="button" class="h-btn h-btn-0 h-btn-i h-btn-s" data-del="${key}" aria-label="${X.remove}">${icon('close')}</button>`;
  if (!p) {
    const why = l.status === 'ambiguous' ? X.ambiguous : l.status === 'no_series' ? X.noSeries : l.code ? X.newCode : l.status ? X.unknown : X.noIdea;
    return `<li class="duda">${thumb}<div><b>${esc(l.text || l.number || l.code || '')}</b><small>${esc(why)}</small>${l.choices?.length ? pickOne(key, l.choices) : `<input class="h-campo" data-find="${key}" placeholder="${X.numberOrName}" aria-label="${X.askWhich}">`}</div>${del}</li>`;
  }
  const have = p.copies.length, news = !have && !p.other;
  return `<li>${thumb}<div><b>${esc(name(p))}</b><small>${esc(S.series === p.series && !have ? '' : seriesOf(p).name)}${have ? ` ${esc(X.already(have))}` : ''}${l.ignored ? ` ${esc(X.ignored(l.ignored))}` : ''}</small>${l.versions?.length ? `<select class="h-sel" data-version="${key}" aria-label="${X.variant}">${l.versions.map((q) => `<option value="${q.id}" ${q.id === p.id ? 'selected' : ''}>${esc(q.variant || X.plain)}</option>`).join('')}</select>` : ''}</div>
    <span class="h-ins ${news ? 'h-ins-ok' : ''}">${news ? (l.quantity > 1 ? `×${l.quantity}` : X.fresh) : `×${l.quantity}`}</span>${del}</li>`;
}

function drawLines() {
  const box = document.getElementById('put-lines');
  if (!box) return;
  const rows = [...P.extra.map((x, i) => ({ ...x, at: `e${i}` })).reverse(), ...P.lines.map((l, i) => ({ ...l, at: `t${i}` }))];
  rows.sort((a, b) => { const doubt = (l) => (l.piece || l.pick ? 1 : 0); return doubt(a) - doubt(b); });
  box.innerHTML = rows.length ? `<ul class="lineas">${rows.slice(0, 400).map(row).join('')}</ul>` : `<p class="h-sub vacia">${X.putHow}</p>`;
  const good = known(), left = open_(), make = left.filter(canMake), total = good.reduce((t, l) => t + l.quantity, 0) + (P.create ? make.reduce((t, l) => t + l.quantity, 0) : 0);
  const firsts = new Set(good.filter((l) => { const p = piece(l.id); return p && !p.copies.length && !p.other; }).map((l) => (S.c.goal === 'versions' ? l.id : `${piece(l.id).series}/${piece(l.id).number || l.id}`)));
  const side = document.querySelector('.detalles'), wait_ = left.length - (P.create ? make.length : 0);
  side.querySelector('.crear').hidden = !make.length;
  side.querySelector('.resumen').innerHTML = rows.length ? [X.fills(firsts.size), good.length ? X.rep(good.reduce((t, l) => t + l.quantity, 0) - firsts.size) : '', wait_ ? `<span class="h-error">${X.unresolved(wait_)}</span>` : ''].filter(Boolean).map((t) => `<span>${t}</span>`).join('') : '';
  const go = side.querySelector('.h-btn-1');
  go.textContent = X.putN(total); go.disabled = !total || P.busy;
  const at = (key) => (key[0] === 'e' ? P.extra : P.lines)[Number(key.slice(1))];
  box.onclick = (e) => { const b = e.target.closest('[data-del]'); if (!b) return; const k = b.dataset.del; (k[0] === 'e' ? P.extra : P.lines).splice(Number(k.slice(1)), 1); if (k[0] === 't') settle(); redraw(); };
  box.onchange = async (e) => {
    const { pick, version, find } = e.target.dataset, l = at(pick || version || find || 'e-1');
    if (pick || version) { if (!e.target.value) return; if ((pick || version)[0] === 'e') l.piece = e.target.value; else { l.pick = e.target.value; settle(); } redraw(); }
    else if (find && e.target.value.trim()) {
      const r = await tool('collection_add', { collection: S.c.id, text: e.target.value, series: P.series || S.series, preview: true }).catch(() => null), got = r?.lines[0];
      if (got?.piece) { if (find[0] === 'e') l.piece = got.piece.id; else { l.pick = got.piece.id; settle(); } }
      else if (got?.choices) l.choices = got.choices; else toast(X.nothing, { bad: true });
      redraw();
    }
  };
}

async function submit() {
  const make = P.create ? P.lines.filter((l) => l.status !== 'found' && canMake(l)) : [], good = known();
  if (P.busy || !(good.length + make.length)) return;
  P.busy = true;
  const d = P.details, extra = Object.fromEntries(Object.entries({ ...d, place: d.place ? placeRef(d.place) : '' }).filter(([, v]) => v));
  const lines = [...good.map((l) => ({ piece: l.id, quantity: l.quantity, ...(l.grade ? { grade: l.grade } : {}), ...(l.photo ? { photo: l.photo } : {}), ...(l.code ? { code: l.code } : {}) })), ...make.map((l) => ({ number: l.number, series: l.series_id || S.c.series[0].id, quantity: l.quantity, ...(l.grade ? { grade: l.grade } : {}) }))];
  try {
    const r = await tool('collection_add', { collection: S.c.id, lines, ...extra, ...(make.length ? { create: true } : {}) });
    Object.assign(P, { text: '', lines: P.lines.filter((l) => l.status !== 'found' && !make.includes(l)), extra: P.extra.filter((x) => !x.piece), create: false });
    P.details.cost_total = '';
    P.busy = false; focusNext = true;
    await reload();
    toast([X.added(r.added), r.fills ? X.fills(r.fills) : '', r.repeated ? X.rep(r.repeated) : ''].filter(Boolean).join(', '), { action: X.undo, run: () => undo(r.change) });
  } catch (e) { oops(e); } finally { P.busy = false; }
}
