// La ficha de una pieza: el hueco, sus ejemplares, dónde se busca y lo que vale.
import { X, cash, day, lang, moment, num, plainCash } from './words.js';
import { ask, confirm, dialog, esc, icon, menu, oops, photoUrl, pickFile, shrink, toast, tool } from './ui.js';
import { S, act, away, cur, open, orders, paper, reload, seriesOf } from './app.js';

const field = (label, input) => `<label class="h-dato"><span>${esc(label)}</span>${input}</label>`;
const value = (v) => `value="${esc(v ?? '')}"`;
export const placeList = () => `<datalist id="places">${S.places.map((p) => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>`;
export const gradeSelect = (name, now = '') => `<select class="h-sel" name="${name}"><option value=""></option>${[...new Set([...S.c.grades, now].filter(Boolean))].map((g) => `<option ${g === now ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>`;
export const placeRef = (text) => S.places.find((p) => p.name === text.trim())?.ref || text.trim();
let openCopy = '';

function copyForm(c, i, many) {
  const show = !many || openCopy === c.id, line = [c.grade, c.place_name, c.spot].filter(Boolean).join(', ') || X.noPlace;
  return `<div class="ejemplar" data-copy="${c.id}">
    ${many ? `<button type="button" class="h-fila" data-open aria-expanded="${show}">${c.photo ? `<img alt="" src="${photoUrl(c.photo)}">` : ''}<span class="h-crece">${esc(line)}</span>${c.status !== 'kept' ? `<span class="h-ins">${esc(X.status[c.status])}</span>` : i === 0 ? `<small>${X.best}</small>` : ''}</button>` : ''}
    ${show ? `<form class="datos">${field(X.grade, gradeSelect('grade', c.grade))}${field(X.where, `<input class="h-campo" name="place" list="places" ${value(c.place_name)}>`)}${field(X.spot, `<input class="h-campo" name="spot" ${value(c.spot)}>`)}
      ${field(X.cost, `<input class="h-campo" name="cost" inputmode="decimal" ${value(plainCash(c.cost_cents))}>`)}${field(X.bought, `<input class="h-campo" name="acquired_on" type="date" ${value(c.acquired_on)}>`)}${field(X.origin, `<input class="h-campo" name="origin" ${value(c.origin)}>`)}${field(X.language, `<input class="h-campo" name="language" ${value(c.language)}>`)}${field(X.note, `<input class="h-campo" name="note" ${value(c.note)}>`)}
      <div class="junto pie"><button type="button" class="h-btn h-btn-s" data-photo>${c.photo ? X.photo : X.addPhoto}</button>${c.sale_ref && c.status === 'sale' ? `<button type="button" class="h-btn h-btn-s" data-listing="${esc(c.sale_ref)}">${X.seeListing}</button>` : ''}<span class="h-crece"></span><button type="button" class="h-btn h-btn-0 h-btn-s" data-menu aria-label="${X.more}">${icon('more')}</button></div></form>` : ''}</div>`;
}

function hunt(p) {
  const w = p.watch;
  if (!w) return p.copies.length ? '' : `<section><form class="buscar junto"><input class="h-campo" name="max" inputmode="decimal" placeholder="${X.maxPrice}" aria-label="${X.maxPrice}" ${value(plainCash(p.max_cents))}><select class="h-sel" name="where" aria-label="${X.where}"><option value="shops">${X.shops}</option><option value="second">${X.second}</option></select><button class="h-btn">${X.start}</button></form></section>`;
  const o = w.offer, limit = w.max_cents !== null && w.max_cents !== undefined ? X.upTo(cash(w.max_cents, cur())) : '';
  return `<section class="${w.state === 'found' ? 'hallada' : ''}"><h3>${w.state === 'found' ? X.found : X.looking}<small>${esc([w.shops ? X.shops : X.second, limit].filter(Boolean).join(', '))}</small></h3>
    ${o ? `<p class="precio"><b>${esc(cash(o.cents, o.currency))}</b> ${o.shop ? esc(X.offerIn(o.shop)) : ''}</p><p class="h-sub">${esc(o.title)}</p>` : `<p class="h-sub">${w.state === 'waiting' ? X.waitingFor : esc(w.error || X.notYet)}</p>`}
    <div class="junto pie">${o?.url ? `<a class="h-btn h-btn-s" href="${esc(o.url)}" target="_blank" rel="noreferrer noopener">${X.seeAd}</a>` : ''}${o ? `<button type="button" class="h-btn h-btn-s" data-bought>${X.boughtIt}</button><button type="button" class="h-btn h-btn-0 h-btn-s" data-asvalue>${X.useValue}</button>` : ''}<span class="h-crece"></span><button type="button" class="h-btn h-btn-0 h-btn-s" data-look>${X.refresh}</button><button type="button" class="h-btn h-btn-0 h-btn-s" data-stop>${X.stop}</button></div></section>`;
}

const worthRow = (v, extra = '') => `<div class="valor"><b>${esc(cash(v.cents, v.currency))}</b><span>${v.url && /^https?:/.test(v.url) ? `<a href="${esc(v.url)}" target="_blank" rel="noreferrer noopener">${esc(v.source)}</a>` : esc(v.source)}${v.grade ? `, ${esc(v.grade)}` : ''}</span><small>${esc(day(v.on_date))}</small>${extra}</div>`;

export function drawPiece(side, p) {
  const s = seriesOf(p), have = p.copies.length, photo = p.copies.find((c) => c.photo)?.photo;
  const versions = S.c.pieces.filter((q) => q.id !== p.id && q.series === p.series && q.number && q.number === p.number), lots = S.c.lots.filter((l) => l.pieces.includes(p.id) && !l.bought_on);
  if (openCopy && !p.copies.some((c) => c.id === openCopy)) openCopy = '';
  const keep = side.dataset.p === p.id ? side.querySelector('.h-rueda')?.scrollTop || 0 : 0;
  side.dataset.p = p.id;
  side.innerHTML = `<div class="h-panel-cab"><button type="button" class="h-btn h-btn-0 h-btn-i movil" data-back aria-label="${X.back}">${icon('back')}</button><span class="h-crece h-corta">${esc([p.number, p.name].filter(Boolean).join(' '))}</span><button type="button" class="h-btn h-btn-0 h-btn-i" data-piece aria-label="${X.more}">${icon('more')}</button></div>
  <div class="h-rueda ficha" data-hoard-thing="hoard://homehoard/piece/${p.id}">
    <div class="cabeza"><div class="muestra ${S.c.shape} ${have ? 'tengo' : 'falta'}">${photo ? `<img alt="" src="${photoUrl(photo)}">` : paper(p)}</div>
      <div class="dice"><b class="${have ? '' : 'h-falta'}">${have ? X.youHave(have) : p.other ? X.otherVersion : X.youMiss}</b><dl><div><dt>${X.series}</dt><dd>${esc(s.name)}</dd></div>${p.variant ? `<div><dt>${X.variant}</dt><dd>${esc(p.variant)}</dd></div>` : ''}${p.rarity ? `<div><dt>${X.rarity}</dt><dd>${esc(p.rarity)}</dd></div>` : ''}${p.note ? `<div><dt>${X.note}</dt><dd>${esc(p.note)}</dd></div>` : ''}</dl>
      <button type="button" class="h-btn ${have ? '' : 'h-btn-1'}" data-got>${have ? X.oneMore : X.gotIt}</button></div></div>
    ${hunt(p)}
    ${have ? `<section>${p.copies.map((c, i) => copyForm(c, i, have > 1)).join('')}</section>` : ''}
    ${versions.length ? `<section><h3>${X.versions}</h3>${versions.map((q) => `<button type="button" class="h-fila" data-to="${q.id}"><span class="h-crece">${esc(q.variant || X.plain)}</span><small>${q.copies.length ? X.youHave(q.copies.length) : X.youMiss}</small></button>`).join('')}</section>` : ''}
    ${lots.length ? `<section><h3>${X.lots}</h3>${lots.map((l) => `<button type="button" class="h-fila" data-lot="${l.id}"><span class="h-crece">${esc(l.name)}</span><small>${esc(X.lotHave(l.have, l.total))}</small></button>`).join('')}</section>` : ''}
    <section><h3>${X.value}</h3>${p.value ? worthRow(p.value) : ''}${p.copies.filter((c) => c.value && c.value.id !== p.value?.id).map((c) => worthRow(c.value)).join('')}<button type="button" class="h-btn h-btn-0 h-btn-s" data-worth>${X.addValue}</button></section>
    ${p.codes ? `<section><h3>${X.codes}</h3><p class="h-sub">${p.codes.map(esc).join(', ')}</p></section>` : ''}
    ${p.gone ? `<section><h3>${X.gone}</h3>${p.gone.map((c) => `<div class="valor"><span>${esc([X.how[c.status], c.gone_to, c.gone_cents !== undefined ? cash(c.gone_cents, c.currency) : ''].filter(Boolean).join(', '))}</span><small>${esc(day(c.gone_on))}</small></div>`).join('')}</section>` : ''}
    ${placeList()}</div>`;
  side.querySelector('.h-rueda').scrollTop = keep;
  wire(side, p);
}

function wire(side, p) {
  const get = (q) => side.querySelector(q), on = (q, fn) => get(q)?.addEventListener('click', fn), one = { piece: p.id };
  on('[data-back]', away);
  on('[data-got]', () => act('collection_add', { lines: [{ piece: p.id, quantity: 1 }] }, (r) => X.added(r.added)));
  on('[data-worth]', () => addValue(p));
  on('[data-stop]', () => act('collection_watch', { action: 'stop', pieces: [p.id] }, X.stopped));
  on('[data-look]', async (e) => { e.target.disabled = true; await act('collection_watch', { action: 'refresh', pieces: [p.id] }, (r) => r.reachable ? X.saved : X.waitingFor); });
  on('[data-asvalue]', () => act('collection_value', { action: 'set', pieces: [p.id], from_offer: true }));
  on('[data-bought]', () => { const o = p.watch.offer; act('collection_add', { lines: [{ piece: p.id, quantity: 1 }], cost: o.currency === cur() ? String(o.cents / 100) : undefined, origin: o.shop, acquired_on: new Date().toLocaleDateString('sv') }, (r) => X.added(r.added)); });
  get('form.buscar')?.addEventListener('submit', (e) => { e.preventDefault(); const f = e.target.elements; act('collection_watch', { action: 'start', pieces: [p.id], ...(f.max.value.trim() ? { max_price: f.max.value } : {}), second_hand: f.where.value === 'second' }, (r) => r.waiting ? X.waitingFor : X.looking); });
  for (const b of side.querySelectorAll('[data-to]')) b.onclick = () => open(b.dataset.to, { scroll: true });
  for (const b of side.querySelectorAll('[data-lot]')) b.onclick = () => orders.lots();
  on('[data-piece]', (e) => menu(e.currentTarget, [[X.edit, () => editPiece(p)], [X.addValue, () => addValue(p)], null,
    [X.deletePiece, async () => { if (!p.copies.length || await confirm(X.deletePiece, X.deleteText(X.pieces(1), X.copies(p.copies.length)), X.remove)) act('collection_piece', { action: 'delete', ...one, confirm: true }, X.deleted); }, { danger: true }]]));
  for (const box of side.querySelectorAll('[data-copy]')) {
    const c = p.copies.find((x) => x.id === box.dataset.copy), send = (action, more = {}, say) => act('collection_piece', { action, piece: p.id, copy: c.id, ...more }, say);
    box.querySelector('[data-open]')?.addEventListener('click', () => { openCopy = openCopy === c.id ? '' : c.id; drawPiece(side, p); });
    box.querySelector('form')?.addEventListener('change', (e) => { const { name, value: v } = e.target; if (name) send('copy', { [name]: name === 'place' ? placeRef(v) : name === 'cost' ? v.trim() || null : v }); });
    box.querySelector('form')?.addEventListener('submit', (e) => { e.preventDefault(); document.activeElement.blur(); });
    box.querySelector('[data-listing]')?.addEventListener('click', async (e) => { const r = await ask('/api/family/open', { uri: e.target.dataset.listing, start: true, mode: window.hoardGestures?.openMode?.() }).catch((err) => ({ ok: false, reason: err.message })); if (!r.ok) toast(X.failed, { bad: true }); else if (!r.opened) window.hoardGestures?.arrive?.(r); });
    box.querySelector('[data-photo]')?.addEventListener('click', async (e) => {
      const put = async () => { const file = await pickFile('image/*', { capture: matchMedia('(pointer:coarse)').matches }); if (file) try { send('copy', { photo: (await shrink(file)).url() }); } catch { toast(X.failed, { bad: true }); } };
      if (c.photo) menu(e.currentTarget, [[X.addPhoto, put], [X.removePhoto, () => send('copy', { photo: '' })]]); else put();
    });
    box.querySelector('[data-menu]')?.addEventListener('click', (e) => menu(e.currentTarget, [
      ...(p.copies.length > 1 && p.copies[0].id !== c.id ? [[X.best, () => send('copy', { best: true })]] : []),
      c.status === 'kept' ? [X.toSwap, () => act('collection_sell', { action: 'swap', copies: [c.id] })] : [X.toKeep, () => act('collection_sell', { action: 'keep', copies: [c.id] })],
      ...(S.full ? [[X.toSell, () => sell(p, c)]] : []), [X.gone, () => goneForm(p, c)], null, [X.never, () => send('remove', {}, X.saved), { danger: true }]]));
  }
}

const form = (body, verb) => `<form class="cuerpo">${body}<div class="h-pie"><button type="button" class="h-btn" data-x>${X.cancel}</button><button class="h-btn h-btn-1">${esc(verb)}</button></div></form>`;
/** Un diálogo corto con campos: `done(valores)` se llama al enviarlo. */
export function askFor(title, body, verb, done) {
  const box = dialog(title, form(body, verb));
  box.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.target)), button = e.submitter || e.target.querySelector('.h-btn-1');
    button.disabled = true;
    if (await done(values, box) !== false) box.close(); else button.disabled = false;
  };
  box.querySelector('input,select,textarea')?.focus();
  return box;
}
const today = () => new Date().toLocaleDateString('sv');
export const addValue = (p) => askFor(X.addValue, field(X.amount, '<input class="h-campo" name="amount" inputmode="decimal" required>') + field(X.date, `<input class="h-campo" name="date" type="date" required ${value(today())}>`) + field(X.source, `<input class="h-campo" name="source" required placeholder="${X.sourceHint}">`) + field(X.link, '<input class="h-campo" name="url" type="url">') + field(X.grade, gradeSelect('grade', p.copies[0]?.grade)), X.save,
  async (v) => !!(await act('collection_value', { action: 'set', pieces: [p.id], ...v })));
const goneForm = (p, c) => askFor(X.gone, field(X.gone, `<select class="h-sel" name="how">${Object.entries(X.how).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>`) + field(X.price, '<input class="h-campo" name="price" inputmode="decimal">') + field(X.to, '<input class="h-campo" name="to">') + field(X.date, `<input class="h-campo" name="on" type="date" ${value(today())}>`), X.save,
  async ({ price, ...v }) => !!(await act('collection_piece', { action: 'gone', piece: p.id, copy: c.id, ...v, ...(price.trim() ? { price } : {}) })));
const sell = (p, c) => askFor(X.toSell, `<p>${esc([p.number, p.name, c.grade].filter(Boolean).join(', '))}</p>` + field(X.price, '<input class="h-campo" name="price" inputmode="decimal">') + (c.value ? `<p class="h-sub">${esc(`${X.value} ${cash(c.value.cents, c.value.currency)}, ${c.value.source}, ${day(c.value.on_date)}`)}</p>` : ''), X.toSell,
  async ({ price }) => { const r = await act('collection_sell', { action: 'prepare', copies: [c.id], ...(price.trim() ? { price } : {}) }, X.sent); return !!r; });
export const editPiece = (p) => askFor(p ? X.edit : X.newPiece, field(X.series, `<select class="h-sel" name="series">${S.c.series.map((s) => `<option value="${s.id}" ${s.id === (p?.series || S.series) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`) + field(X.number, `<input class="h-campo" name="number" ${value(p?.number)}>`) + field(X.name, `<input class="h-campo" name="name" ${value(p?.name)}>`) + field(X.variant, `<input class="h-campo" name="variant" ${value(p?.variant)}>`) + field(X.rarity, `<input class="h-campo" name="rarity" ${value(p?.rarity)}>`)
  + field(X.maxPrice, `<input class="h-campo" name="max_price" inputmode="decimal" ${value(plainCash(p?.max_cents))}>`) + field(X.codes, '<input class="h-campo" name="barcode" inputmode="numeric">') + field(X.note, `<input class="h-campo" name="note" ${value(p?.note)}>`) + `<div class="h-dato"><span>${X.wanted}</span><input type="checkbox" class="h-int" name="wanted" ${!p || p.wanted ? 'checked' : ''} aria-label="${X.wanted}"></div>`, p ? X.save : X.add,
  async (v) => { const r = await act('collection_piece', { action: p ? 'update' : 'create', ...(p ? { piece: p.id } : {}), ...v, wanted: v.wanted === 'on', max_price: v.max_price.trim() || null, barcode: v.barcode.trim() || undefined }); if (r && !p) open(r.piece.id, { scroll: true }); return !!r; });
