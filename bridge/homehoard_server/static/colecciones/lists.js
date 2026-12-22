// Lo que se hace con la colección entera: crearla, importarla, cambiar con alguien, los lotes, el valor y buscar lo que falta.
import { X, cash, day, lang, moment, num, plainCash } from './words.js';
import { ask, confirm, dialog, esc, icon, oops, photoUrl, pickFile, toast, tool } from './ui.js';
import { S, act, cur, draw, full, go, open, piece, reload, undo } from './app.js';
import { editPiece, placeList, placeRef } from './piece.js';

const field = (label, input) => `<label class="h-dato"><span>${esc(label)}</span>${input}</label>`;
const value = (v) => `value="${esc(v ?? '')}"`;
export const newPiece = () => editPiece(null);

// ------------------------------------------------------------------ crear y editar
export function edit(c) {
  const rows = c ? c.series.map((s) => ({ ...s })) : [{ name: '', code: '', year: '', total: null }];
  const line = (s, i) => `<tr data-i="${i}"><td><input class="h-campo" name="s-name" aria-label="${X.name}" ${value(s.name)}></td><td><input class="h-campo" name="s-code" aria-label="${X.code}" maxlength="12" ${value(s.code)}></td><td><input class="h-campo" name="s-year" aria-label="${X.year}" ${value(s.year)}></td><td><input class="h-campo h-num" name="s-total" aria-label="${X.totalPieces}" inputmode="numeric" placeholder="${s.progress?.total || ''}" ${value(s.total)}></td><td><button type="button" class="h-btn h-btn-0 h-btn-i h-btn-s" data-drop aria-label="${X.removeSeries}">${icon('close')}</button></td></tr>`;
  const box = dialog(c ? X.editCollection : X.newCollection, `<form class="cuerpo editar">
    ${field(X.name, `<input class="h-campo" name="name" required ${value(c?.name)}>`)}${field(X.kind, `<input class="h-campo" name="kind" placeholder="${X.kindHint}" ${value(c?.kind)}>`)}
    ${field(X.shape, `<select class="h-sel" name="shape">${Object.entries(X.shapes).map(([k, t]) => `<option value="${k}" ${k === (c?.shape || 'card') ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}${field(X.goal, `<select class="h-sel" name="goal">${Object.entries(X.goals).map(([k, t]) => `<option value="${k}" ${k === (c?.goal || 'numbers') ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
    ${field(X.defaultPlace, `<input class="h-campo" name="place" list="places" ${value(c?.place_name)}>`)}${c ? field(X.grades, `<input class="h-campo" name="grades" ${value(c.grades.join(', '))}>`) : ''}
    <h3>${X.allSeries}</h3><table class="filas"><thead><tr><th>${X.name}</th><th>${X.code}</th><th>${X.year}</th><th class="h-num">${X.totalPieces}</th><th></th></tr></thead><tbody></tbody></table><button type="button" class="h-btn h-btn-0 h-btn-s" data-more>${X.addSeries}</button>
    <div class="h-pie">${c ? `<button type="button" class="h-btn h-btn-0 h-btn-x" data-delete>${X.deleteCollection}</button><span class="h-crece"></span>` : ''}<button type="button" class="h-btn" data-x>${X.cancel}</button><button class="h-btn h-btn-1">${X.save}</button></div></form>${placeList()}`);
  const body = box.querySelector('tbody'), dropped = [];
  const read = () => [...body.rows].forEach((tr) => { const s = rows[tr.dataset.i]; for (const k of ['name', 'code', 'year']) s[k] = tr.querySelector(`[name=s-${k}]`).value.trim(); const t = tr.querySelector('[name=s-total]').value.trim(); s.total = /^\d+$/.test(t) ? Number(t) : null; });
  const paint = () => { body.innerHTML = rows.map(line).join(''); };
  paint();
  box.querySelector('[data-more]').onclick = () => { read(); rows.push({ name: '', code: '', year: '', total: null }); paint(); body.rows[rows.length - 1].querySelector('input').focus(); };
  body.onclick = async (e) => { const b = e.target.closest('[data-drop]'); if (!b) return; read(); const i = Number(b.closest('tr').dataset.i), s = rows[i]; if (s.id && s.progress.copies && !await confirm(X.removeSeries, X.deleteText(X.pieces(s.progress.total), X.copies(s.progress.copies)), X.remove)) return; if (s.id) dropped.push({ id: s.id, remove: true }); rows.splice(i, 1); paint(); };
  box.querySelector('[data-delete]')?.addEventListener('click', async () => {
    if (!await confirm(X.reallyDelete(c.name), X.deleteText(X.pieces(c.pieces.length), X.copies(c.progress.copies)), X.delete)) return;
    try { const r = await tool('collection_save', { collection: c.id, delete: true, confirm: true }); box.close(); S.list = S.list.filter((x) => x.id !== c.id); S.c = null; S.byId = new Map(); if (S.list.length) await go(S.list[0].id); else draw(); toast(X.deleted, { action: X.undo, run: () => undo(r.change) }); } catch (e) { oops(e); }
  });
  box.querySelector('form').onsubmit = async (e) => {
    e.preventDefault(); read();
    const v = Object.fromEntries(new FormData(e.target));
    const series = [...rows.filter((s) => s.name || s.code).map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, code: s.code, year: s.year, ...(s.total !== (s.id ? c.series.find((x) => x.id === s.id).total : undefined) ? { total: s.total } : {}) })), ...dropped];
    try {
      const r = await tool('collection_save', { ...(c ? { collection: c.id, grades: v.grades.split(',').map((g) => g.trim()).filter(Boolean) } : {}), name: v.name, kind: v.kind, shape: v.shape, goal: v.goal, place: placeRef(v.place), series });
      box.close();
      if (c) await reload(); else await go(r.collection.id);
      toast(X.saved);
    } catch (err) { oops(err); }
  };
  box.querySelector('[name=name]').focus();
}

// ------------------------------------------------------------------ importar
const FIELDS = ['series', 'code', 'number', 'name', 'variant', 'rarity', 'quantity', 'grade', 'language', 'place', 'spot', 'cost', 'acquired_on', 'origin', 'value', 'value_date', 'value_source', 'value_url', 'barcode', 'wanted', 'note'];
export function importing(file) {
  let text = '', columns = null, turn = 0, wait = 0, name = '', ready = null;
  const box = dialog(X.impTitle, `<form class="importar"><div class="entrada"><textarea class="h-campo" name="text" spellcheck="false" placeholder="${esc(X.impHint)}" aria-label="${X.impTitle}"></textarea><button type="button" class="h-btn h-btn-s" data-file>${X.file}</button></div>
    <div class="previa h-rueda"></div>
    <div class="opciones"><label class="h-dato"><span>${X.into}</span><select class="h-sel" name="into"><option value="">${X.newOne}</option>${S.list.map((c) => `<option value="${c.id}" ${c.id === S.c?.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><label class="h-dato" data-name><span>${X.called}</span><input class="h-campo" name="name"></label>
      <div class="h-dato" data-owned hidden><span>${X.saysNothing}</span><div class="h-seg" role="group"><button type="button" data-own="listed" aria-pressed="true">${X.iMiss}</button><button type="button" data-own="all" aria-pressed="false">${X.iHave}</button></div></div>
      <label class="h-dato" data-from hidden><span>${X.valueFrom}</span><input class="h-campo" name="value_source" placeholder="${X.sourceHint}"></label><label class="h-dato" data-from hidden><span>${X.valueDate}</span><input class="h-campo" name="value_date" type="date"></label></div>
    <div class="fallos"></div><div class="h-pie"><span class="h-crece resumen" role="status"></span><button type="button" class="h-btn" data-x>${X.cancel}</button><button class="h-btn h-btn-1" disabled>${X.importList}</button></div></form>`, { wide: true });
  const $ = (q) => box.querySelector(q), f = $('form').elements;
  let owned = 'listed';
  const args = (preview) => ({ text, preview, owned, ...(f.into.value ? { collection: f.into.value } : { name: f.name.value.trim() || name }), ...(columns ? { columns } : {}), ...(f.value_source.value.trim() ? { value_source: f.value_source.value.trim() } : {}), ...(f.value_date.value ? { value_date: f.value_date.value } : {}) });
  async function look() {
    const mine = ++turn;
    $('[data-name]').hidden = !!f.into.value;
    if (!text.trim()) { $('.previa').innerHTML = ''; ready = null; $('.h-btn-1').disabled = true; $('.resumen').textContent = ''; return; }
    try {
      const r = await tool('collection_import', args(true));
      if (mine !== turn) return;
      ready = r; paint(r);
    } catch (e) { if (mine !== turn) return; ready = null; $('.resumen').innerHTML = `<span class="h-error">${esc(e.message)}</span>`; $('.h-btn-1').disabled = true; if (e.code !== 'no_columns') $('.previa').innerHTML = ''; }
  }
  function paint(r) {
    const by = Object.fromEntries(Object.entries(r.mapping).map(([k, i]) => [i, k]));
    $('.previa').innerHTML = `<table class="h-tabla"><thead><tr>${r.columns.map((c, i) => `<th><select class="h-sel" data-col="${i}" aria-label="${esc(c)}"><option value="">${X.ignore}</option>${FIELDS.map((k) => `<option value="${k}" ${by[i] === k ? 'selected' : ''}>${X.field[k]}</option>`).join('')}</select><span class="h-sub">${esc(c)}</span></th>`).join('')}</tr></thead><tbody>${r.sample.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const noFrom = r.problems.some((p) => /^value_without/.test(p.code));
    $('[data-owned]').hidden = r.says_owned;
    for (const el of box.querySelectorAll('[data-from]')) el.hidden = !('value' in r.mapping) || (!noFrom && !f.value_source.value && !f.value_date.value);
    $('.fallos').innerHTML = r.problems.length ? `<details><summary>${esc([...new Set(r.problems.map((p) => p.code))].map((k) => `${X.problem[k] || k} (${num(r.problems.filter((p) => p.code === k).length)})`).join(', '))}</summary><ul>${r.problems.slice(0, 60).map((p) => `<li>${X.line} ${p.line}: ${esc(X.problem[p.code] || p.code)}, «${esc(p.text)}»</li>`).join('')}</ul></details>` : '';
    $('.resumen').textContent = [r.new_series.length ? X.impSeries(r.new_series.length) : '', X.impNew(r.new_pieces), r.known_pieces ? X.impKnown(r.known_pieces) : '', X.impCopies(r.new_copies)].filter(Boolean).join(', ');
    $('.h-btn-1').textContent = X.imp(r.rows); $('.h-btn-1').disabled = false;
  }
  const soon = () => { clearTimeout(wait); wait = setTimeout(look, 220); };
  async function load(it) {
    if (!it) return;
    name = it.name.replace(/\.[^.]+$/, '').replaceAll('_', ' '); if (!f.name.value) f.name.value = name;
    try {
      if (/\.(xlsx|xlsm|ods)$/i.test(it.name)) { const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(it); }); text = (await ask('/api/collecting/table', { name: it.name, data })).text; }
      else { const raw = await it.arrayBuffer(); try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { text = new TextDecoder('windows-1252').decode(raw); } }
      f.text.value = text.length > 60_000 ? `${text.slice(0, 60_000)}\n…` : text; f.text.dataset.whole = text.length > 60_000 ? '1' : '';
      columns = null; look();
    } catch (e) { oops(e); }
  }
  f.text.oninput = () => { text = f.text.value; columns = null; soon(); };
  $('[data-file]').onclick = async () => load(await pickFile('.csv,.tsv,.txt,.md,.xlsx,.xlsm,.ods,text/*'));
  f.into.onchange = look; f.name.oninput = soon; f.value_source.oninput = soon; f.value_date.onchange = look;
  $('.previa').onchange = (e) => { const i = Number(e.target.dataset.col), k = e.target.value, was = { ...ready.mapping }; for (const x of Object.keys(was)) if (was[x] === i) was[x] = -1; if (k) was[k] = i; columns = Object.fromEntries(FIELDS.map((x) => [x, was[x] ?? -1])); look(); };
  $('[data-owned]').onclick = (e) => { const b = e.target.closest('[data-own]'); if (!b) return; owned = b.dataset.own; for (const x of box.querySelectorAll('[data-own]')) x.setAttribute('aria-pressed', String(x === b)); look(); };
  box.addEventListener('dragover', (e) => e.preventDefault());
  box.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); load(e.dataTransfer.files[0]); });
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!f.into.value && !f.name.value.trim()) { f.name.setAttribute('aria-invalid', 'true'); f.name.focus(); return; }
    $('.h-btn-1').disabled = true;
    try { const r = await tool('collection_import', args(false)); box.close(); await go(r.collection.id); toast(`${X.imported}: ${X.pieces(r.new_pieces + r.known_pieces)}, ${X.copies(r.new_copies)}`, r.change ? { action: X.undo, run: () => undo(r.change) } : {}); } catch (err) { oops(err); $('.h-btn-1').disabled = false; }
  };
  if (file) load(file);
  look(); f.text.focus();
}

// ------------------------------------------------------------------ cambiar con alguien
const clip = async (text) => { try { await navigator.clipboard.writeText(text); toast(X.copied); } catch { dialog(X.copy, `<div class="cuerpo"><textarea class="h-campo" rows="10" readonly>${esc(text)}</textarea></div>`).querySelector('textarea').select(); } };
export function trading() {
  let turn = 0, wait = 0;
  const off = new Set();
  const box = dialog(X.trade, `<form class="cambio"><div class="dos"><label><span>${X.theyHave}</span><textarea class="h-campo" name="they_have" rows="4" spellcheck="false" placeholder="${X.theirHint}"></textarea></label><label><span>${X.theyWant}</span><textarea class="h-campo" name="they_want" rows="4" spellcheck="false" placeholder="${X.theirHint}"></textarea></label></div>
    <div class="dos encaje h-rueda"><p class="h-sub">${X.tradeEmpty}</p></div><div class="h-pie"><button type="button" class="h-btn h-btn-0" data-mine>${X.myLists}</button><span class="h-crece"></span><input class="h-campo quien" name="with" placeholder="${X.withWho}" aria-label="${X.withWho}"><button class="h-btn h-btn-1" disabled>${X.doTrade}</button></div></form>`, { wide: true });
  const $ = (q) => box.querySelector(q), f = $('form').elements;
  let found = null;
  const list = (rows, kind, none) => rows.length ? `<ul class="lineas">${rows.map((p) => { const k = `${kind}:${p.copy || p.id}`; return `<li><label><input type="checkbox" class="h-cas" data-k="${k}" ${off.has(k) ? '' : 'checked'}><div><b>${esc([p.number, p.name, p.variant].filter(Boolean).join(' '))}</b><small>${esc([p.series_name, p.grade, p.value ? cash(p.value.cents, p.value.currency) : ''].filter(Boolean).join(', '))}</small></div></label></li>`; }).join('')}</ul>` : `<p class="h-sub">${none}</p>`;
  const paint = () => {
    const get = found.get.filter((p) => !off.has(`get:${p.id}`)), give = found.give.filter((p) => !off.has(`give:${p.copy}`));
    $('.encaje').innerHTML = `<section><h3>${X.youGet}<small>${num(get.length)}</small></h3>${list(found.get, 'get', X.noGet)}</section><section><h3>${X.youGive}<small>${num(give.length)}</small></h3>${list(found.give, 'give', X.noGive)}</section>${found.not_understood.length ? `<p class="h-error">${esc(X.notUnderstood(found.not_understood.join(', ')))}</p>` : ''}`;
    $('.h-btn-1').disabled = !(get.length + give.length);
  };
  const look = async () => {
    const mine = ++turn;
    if (!f.they_have.value.trim() && !f.they_want.value.trim()) { $('.encaje').innerHTML = `<p class="h-sub">${X.tradeEmpty}</p>`; $('.h-btn-1').disabled = true; return; }
    try { const r = await tool('collection_trade', { collection: S.c.id, action: 'compare', they_have: f.they_have.value, they_want: f.they_want.value }); if (mine === turn) { found = r; off.clear(); paint(); } } catch (e) { if (mine === turn) $('.encaje').innerHTML = `<p class="h-error">${esc(e.message)} ${esc(e.hint || '')}</p>`; }
  };
  for (const k of ['they_have', 'they_want']) f[k].oninput = () => { clearTimeout(wait); wait = setTimeout(look, 250); };
  $('.encaje').onchange = (e) => { const k = e.target.dataset.k; if (!k) return; e.target.checked ? off.delete(k) : off.add(k); paint(); };
  $('[data-mine]').onclick = async () => { const r = await tool('collection_trade', { collection: S.c.id, action: 'lists' }).catch(oops); if (r) clip(`${X.missing}\n${r.missing || '-'}\n\n${X.repeated}\n${r.repeated || '-'}`); };
  $('form').onsubmit = async (e) => { e.preventDefault(); const r = await act('collection_trade', { action: 'do', give: found.give.filter((p) => !off.has(`give:${p.copy}`)).map((p) => p.copy), take: found.get.filter((p) => !off.has(`get:${p.id}`)).map((p) => p.id), with: f.with.value.trim() }, X.traded); if (r) box.close(); };
  f.they_have.focus();
}

export async function copyList() {
  const r = await tool('collections', { collection: S.c.id, show: S.show, ...(S.series ? { series: S.series } : {}), limit: 1 }).catch(oops);
  if (r) clip(r.text);
}

// ------------------------------------------------------------------ vender las repetidas
export function selling() {
  const rows = S.c.pieces.filter((p) => !S.series || p.series === S.series).flatMap((p) => p.copies.slice(1).filter((c) => c.status !== 'sale').map((c) => ({ p, c }))), on = new Set(), price = new Map(rows.filter((r) => r.c.value).map((r) => [r.c.id, plainCash(r.c.value.cents)]));
  const box = dialog(X.toSell, `<form class="venta"><div class="h-rueda"><table class="h-tabla"><thead><tr><th><input type="checkbox" class="h-cas" data-all aria-label="${X.every}"></th><th>${X.photo}</th><th>${X.piece}</th><th>${X.grade}</th><th>${X.value}</th><th class="h-num">${X.price}</th></tr></thead><tbody>${rows.map(({ p, c }) => `<tr><td><input type="checkbox" class="h-cas" data-id="${c.id}" aria-label="${esc(full(p))}"></td><td>${c.photo ? `<img loading="lazy" alt="" src="${photoUrl(c.photo)}">` : `<small>${X.withoutPhoto}</small>`}</td><td>${esc(full(p))}</td><td>${esc(c.grade || '')}${c.status === 'swap' ? ` <span class="h-ins">${X.status.swap}</span>` : ''}</td><td>${c.value ? `${esc(cash(c.value.cents, c.value.currency))} <small>${esc(c.value.source)}, ${esc(day(c.value.on_date))}</small>` : ''}</td><td class="h-num"><input class="h-campo h-num" data-price="${c.id}" inputmode="decimal" aria-label="${X.price}" ${value(price.get(c.id))}></td></tr>`).join('')}</tbody></table></div>
    <div class="h-pie"><span class="h-crece h-sub">${X.nothingPublished}</span><button type="button" class="h-btn" data-swap disabled>${X.forSwap}</button><button class="h-btn h-btn-1" disabled>${X.prepare(0)}</button></div></form>`, { wide: true });
  const $ = (q) => box.querySelector(q), count = () => { $('.h-btn-1').textContent = X.prepare(on.size); $('.h-btn-1').disabled = !on.size || on.size > 40; $('[data-swap]').disabled = !on.size; };
  $('form').oninput = (e) => {
    const d = e.target.dataset;
    if ('all' in d) for (const b of box.querySelectorAll('[data-id]')) { b.checked = e.target.checked; b.checked ? on.add(b.dataset.id) : on.delete(b.dataset.id); }
    else if (d.id) e.target.checked ? on.add(d.id) : on.delete(d.id); else if (d.price) price.set(d.price, e.target.value.trim());
    count();
  };
  $('[data-swap]').onclick = async () => { if (await act('collection_sell', { action: 'swap', copies: [...on] })) box.close(); };
  $('form').onsubmit = async (e) => {
    e.preventDefault(); $('.h-btn-1').disabled = true;
    const r = await act('collection_sell', { action: 'prepare', copies: [...on], prices: Object.fromEntries([...on].filter((id) => price.get(id)).map((id) => [id, price.get(id)])) }, (x) => X.prepareN(x.count));
    if (r) box.close(); else count();
  };
}

// ------------------------------------------------------------------ lotes
export function lots() {
  const box = dialog(X.lots, '<div class="lotes"></div>', { wide: true }), at = box.querySelector('.lotes');
  let form = null;
  const paint = () => {
    const open_ = S.c.lots;
    at.innerHTML = `<div class="h-rueda">${open_.length ? `<ul class="lineas">${open_.map((l) => `<li data-lot="${l.id}"><div><b>${esc(l.name)}</b><small>${esc([l.price_cents !== null ? cash(l.price_cents, cur()) : '', l.note].filter(Boolean).join(', '))}</small></div><div class="cuanto">${l.bought_on ? `<span class="h-ins h-ins-ok">${esc(X.lotBought(day(l.bought_on)))}</span>` : `<b>${X.lotNew(l.new.length)}</b><small>${esc(X.lotHave(l.have, l.total))}${l.cents_per_new !== null && l.cents_per_new !== undefined ? `, ${esc(X.each(cash(l.cents_per_new, cur())))}` : ''}</small>`}</div>
      <i class="nivel" style="--v:${l.total ? l.have / l.total : 0}"></i><div class="junto"><button type="button" class="h-btn h-btn-0 h-btn-s" data-a="see">${X.seeInAlbum}</button>${l.url && /^https?:/.test(l.url) ? `<a class="h-btn h-btn-0 h-btn-s" href="${esc(l.url)}" target="_blank" rel="noreferrer noopener">${X.open}</a>` : ''}${l.bought_on ? '' : `<button type="button" class="h-btn h-btn-s" data-a="buy">${X.buyLot}</button>`}<button type="button" class="h-btn h-btn-0 h-btn-s" data-a="edit">${X.edit}</button><button type="button" class="h-btn h-btn-0 h-btn-i h-btn-s" data-a="delete" aria-label="${X.remove}">${icon('trash')}</button></div></li>`).join('')}</ul>` : `<div class="h-vacio"><b>${X.noLots}</b><span>${X.lotHint}</span></div>`}</div>
    ${form ? `<form class="cuerpo">${field(X.name, `<input class="h-campo" name="name" required ${value(form.name)}>`)}${field(X.lotPieces, `<textarea class="h-campo" name="pieces" rows="3" ${form.id ? '' : 'required'} placeholder="${X.putHint}">${esc(form.text || '')}</textarea>`)}${field(X.price, `<input class="h-campo" name="price" inputmode="decimal" ${value(plainCash(form.price_cents))}>`)}${field(X.link, `<input class="h-campo" name="url" type="url" ${value(form.url)}>`)}${field(X.note, `<input class="h-campo" name="note" ${value(form.note)}>`)}<div class="h-pie"><button type="button" class="h-btn" data-a="cancel">${X.cancel}</button><button class="h-btn h-btn-1">${X.save}</button></div></form>` : `<div class="h-pie"><button type="button" class="h-btn h-btn-1" data-a="new">${X.newLot}</button></div>`}`;
    at.querySelector('form')?.addEventListener('submit', async (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); const r = await act('collection_lots', { action: 'save', ...(form.id ? { lot: form.id } : {}), name: v.name, url: v.url, note: v.note, price: v.price, ...(v.pieces.trim() && v.pieces !== form.text ? { pieces: v.pieces, series: S.series } : {}) }); if (r) { form = null; paint(); } });
  };
  at.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a, l = S.c.lots.find((x) => x.id === e.target.closest('[data-lot]')?.dataset.lot);
    if (a === 'new') { form = {}; paint(); at.querySelector('[name=name]').focus(); } else if (a === 'cancel') { form = null; paint(); }
    else if (a === 'edit') { form = { ...l, text: S.c.series.map((s) => { const m = l.pieces.map(piece).filter((p) => p.series === s.id); return m.length ? `${s.code || s.name}: ${m.map((p) => p.number || p.name).join(', ')}` : ''; }).filter(Boolean).join('\n') }; paint(); at.querySelector('form').scrollIntoView(); }
    else if (a === 'see') { S.lit = new Set(l.pieces); S.show = 'every'; S.series = ''; S.q = ''; box.close(); draw(); }
    else if (a === 'delete') { if (await act('collection_lots', { action: 'delete', lot: l.id }, X.deleted)) paint(); }
    else if (a === 'buy') { if (await act('collection_lots', { action: 'buy', lot: l.id }, (r) => `${X.added(r.added)}, ${X.fills(r.fills)}`)) paint(); }
  };
  paint();
}

// ------------------------------------------------------------------ lo que vale
export async function worth() {
  const r = await tool('collection_value', { collection: S.c.id, action: 'report', limit: 200 }).catch(oops);
  if (!r) return;
  const w = r.collection.worth, top = r.copies.filter((c) => c.value);
  const box = dialog(X.worth, `<div class="valores"><dl class="cifras"><div><dt>${X.total}</dt><dd>${esc(cash(w.cents, w.currency))}</dd><small>${esc(X.valued(w.valued, w.copies))}</small></div><div><dt>${X.paid}</dt><dd>${esc(cash(w.cost_cents, w.currency))}</dd><small>${esc(X.valued(w.costed, w.copies))}</small></div></dl>
    <div class="h-rueda">${w.sources.length ? `<table class="h-tabla"><thead><tr><th>${X.sources}</th><th class="h-num">${X.copies(2).replace(/^\S+ /, '')}</th><th>${X.date}</th><th class="h-num">${X.value}</th></tr></thead><tbody>${w.sources.map((s) => `<tr><td>${esc(s.source)}</td><td class="h-num">${num(s.copies)}</td><td>${esc(s.from === s.to ? day(s.to) : `${day(s.from)}, ${day(s.to)}`)}</td><td class="h-num">${esc(cash(s.cents, w.currency))}</td></tr>`).join('')}</tbody></table>
    <table class="h-tabla"><thead><tr><th>${X.piece}</th><th>${X.grade}</th><th>${X.date}</th><th class="h-num">${X.value}</th></tr></thead><tbody>${top.map((c) => `<tr data-to="${c.id}" tabindex="0"><td>${esc([c.number, c.name, c.variant].filter(Boolean).join(' '))}</td><td>${esc(c.grade || '')}</td><td>${esc(day(c.value.on_date))}</td><td class="h-num">${esc(cash(c.value.cents, c.value.currency))}</td></tr>`).join('')}</tbody></table>` : `<div class="h-vacio"><b>${X.noValue}</b></div>`}</div>
    <div class="h-pie"><button type="button" class="h-btn" data-report>${X.report}</button></div></div>`, { wide: true });
  box.querySelector('[data-report]').onclick = () => window.open(`/colecciones/${S.c.id}/informe?lang=${lang}`, '_blank');
  for (const tr of box.querySelectorAll('[data-to]')) tr.onclick = () => { box.close(); open(tr.dataset.to, { scroll: true }); };
}

// ------------------------------------------------------------------ buscar lo que falta
export function watching(pieces) {
  const gaps = S.c.pieces.filter((p) => p.wanted && !p.copies.length && !p.other && !p.watch && (!S.series || p.series === S.series)), mine = pieces || gaps, many = mine.length > 60;
  const seen = S.c.pieces.filter((p) => p.watch).sort((a, b) => (a.watch.offer?.cents ?? 1e9) - (b.watch.offer?.cents ?? 1e9));
  const box = dialog(X.lookSeries, `<div class="caza"><form class="cuerpo"><p>${esc(pieces ? pieces.map((p) => full(p)).join(', ') : `${S.series ? `${S.c.series.find((s) => s.id === S.series).name}: ` : ''}${X.everyMissing(gaps.length)}`)}</p>${many ? `<p class="h-error">${X.tooMany}</p>` : ''}
    ${field(X.maxPrice, '<input class="h-campo" name="max" inputmode="decimal">')}${field(X.where, `<select class="h-sel" name="where"><option value="shops">${X.shops}</option><option value="second">${X.second}</option></select>`)}<div class="h-pie"><button class="h-btn h-btn-1" ${!mine.length || many ? 'disabled' : ''}>${X.start}</button></div></form>
    ${seen.length ? `<section><h3>${X.watched}<button type="button" class="h-btn h-btn-0 h-btn-s" data-now>${X.refresh}</button></h3><ul class="lineas">${seen.map((p) => `<li data-to="${p.id}"><div><b>${esc(full(p))}</b><small>${esc(p.watch.offer ? [p.watch.offer.title, p.watch.offer.shop && X.offerIn(p.watch.offer.shop)].filter(Boolean).join(', ') : p.watch.state === 'waiting' ? X.waitingFor : p.watch.error || X.notYet)}</small></div>${p.watch.offer ? `<span class="h-ins ${p.watch.state === 'found' ? 'h-ins-on' : ''}">${esc(cash(p.watch.offer.cents, p.watch.offer.currency))}</span>` : ''}</li>`).join('')}</ul></section>` : ''}</div>`);
  box.querySelector('form').onsubmit = async (e) => { e.preventDefault(); const v = e.target.elements; e.submitter.disabled = true; const r = await act('collection_watch', { action: 'start', pieces: mine.map((p) => p.id), ...(v.max.value.trim() ? { max_price: v.max.value } : {}), second_hand: v.where.value === 'second' }, (x) => x.waiting ? X.waitingFor : X.started(x.count)); if (r) box.close(); else e.submitter.disabled = false; };
  box.querySelector('[data-now]')?.addEventListener('click', async (e) => { e.target.disabled = true; const r = await act('collection_watch', { action: 'refresh' }, (x) => x.reachable ? X.saved : X.waitingFor); if (r) { box.close(); watching(pieces); } });
  for (const li of box.querySelectorAll('[data-to]')) li.onclick = () => { box.close(); open(li.dataset.to, { scroll: true }); };
}

// ------------------------------------------------------------------ cambios
export async function changes() {
  const r = await tool('collections', { collection: S.c.id, show: 'changes' }).catch(oops);
  if (!r) return;
  const say = (c) => [c.detail.name || c.detail.text || '', c.detail.copies ? X.copies(c.detail.copies) : c.detail.count ? num(c.detail.count) : ''].filter(Boolean).join(', '), last = r.changes.find((c) => !c.undone);
  const box = dialog(X.changes, `<div class="cambios h-rueda"><ul class="lineas">${r.changes.map((c) => `<li class="${c.undone ? 'deshecho' : ''}"><div><b>${esc(X.change[c.what] || c.what)}</b><small>${esc(say(c))}</small></div><small>${esc(moment(c.at))}</small>${c.undone ? `<small>${X.undone}</small>` : `<button type="button" class="h-btn h-btn-0 h-btn-s" data-undo="${c.id}">${X.undo}</button>`}</li>`).join('')}</ul></div>`);
  box.onclick = async (e) => { const b = e.target.closest('[data-undo]'); if (!b) return; try { await undo(Number(b.dataset.undo)); box.close(); changes(); } catch (err) { oops(err); } };
}
