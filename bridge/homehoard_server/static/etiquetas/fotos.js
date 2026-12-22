// Inventario con fotos desde el móvil, delante del cajón: se hacen, el ordenador las mira y aquí mismo se decide qué se guarda.
import { L, num } from './textos.js';
import { esc, api, pickPhoto, icon } from './comun.js';

const PATH = '/api/t/looks', MAX = 8;
let photos = [], shown = null, timer = 0;
const placeOf = (v) => `${v.kind}:${encodeURIComponent(v.id)}`;
const act = (name, text, ico = '', cls = '', off = false) => `<button type="button" class="${cls}" data-do="${name}" ${off ? 'disabled' : ''}>${ico ? icon(ico) : ''}<span>${text}</span></button>`;

// ------------------------------------------------------------------ hacerlas
const picker = () => `<div id="shots">${photos.length ? `<ul class="shots">${photos.map((p, i) => `<li><img src="${p}" alt="${L.photoN(i + 1)}"><button type="button" data-do="drop-photo" data-n="${i}" aria-label="${L.removePhoto(i + 1)}">${icon('close')}</button></li>`).join('')}</ul>` : `<p class="muted">${L.photosHelp}</p>`}
  <div class="actions">${act('one-photo', photos.length ? L.anotherPhoto : L.takeOne, 'camera', photos.length ? '' : 'primary', photos.length >= MAX)}${photos.length ? act('look', L.seeWhat, 'search', 'primary') : ''}</div></div>`;
export const openPicker = (openSheet, v) => { photos = []; openSheet(L.photosOf(v.name), picker()); };
const redraw = () => { const box = document.getElementById('shots'); if (box) box.outerHTML = picker(); };
export async function onePhoto() { const p = await pickPhoto(); if (p) photos.push(p); redraw(); }
export function dropPhoto(n) { photos.splice(n, 1); redraw(); }
export async function send(v, lang) { await api(PATH, { place: `${v.kind}:${v.id}`, photos, lang }); photos = []; }

// ------------------------------------------------------------------ lo que se ha visto
/** El trozo de foto de cada cosa nueva, si el ordenador no ha podido cortarlo. */
async function cut(look) {
  const crops = {}, want = look.added.filter((x) => x.item && x.pending && !x.cut);
  for (const n of new Set(want.map((x) => x.photo))) {
    const answer = await fetch(`${PATH}/${look.id}/photo/${n}`).catch(() => null);
    const picture = answer?.ok && await createImageBitmap(await answer.blob(), { imageOrientation: 'from-image' }).catch(() => null);
    if (!picture) continue;
    for (const x of want.filter((w) => w.photo === n)) {
      const [l, t, r, b] = (x.box || [0, 0, 1000, 1000]).map((e) => e / 1000), air = x.box ? 0.08 * Math.max(r - l, b - t) : 0;
      const left = Math.max(0, l - air) * picture.width, top = Math.max(0, t - air) * picture.height;
      const w = Math.min(1, r + air) * picture.width - left, h = Math.min(1, b + air) * picture.height - top, k = Math.min(1, 900 / Math.max(w, h));
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
      canvas.getContext('2d').drawImage(picture, left, top, w, h, 0, 0, canvas.width, canvas.height);
      crops[x.item] = canvas.toDataURL('image/jpeg', 0.86);
    }
    picture.close();
  }
  if (Object.keys(crops).length) await api(`${PATH}/${look.id}/crops`, { crops });
  return Object.keys(crops);
}
const rowOf = (look) => (x, i) => `<li><label class="row"><input type="checkbox" name="thing" value="${esc(x.item)}" checked>${x.cut ? `<img src="${PATH}/crop/${esc(x.item)}" alt="">` : `<span class="noimg">${icon('box')}</span>`}
  <div><strong>${esc(x.name)}${x.quantity > 1 ? ` × ${num(x.quantity)}` : ''}</strong>${x.from ? `<span>${L.comesFrom(esc(x.from.split(' › ').slice(2).join(' › ') || x.from))}</span>` : x.had !== undefined ? `<span>${L.moreThan(num(x.seen), num(x.had))}</span>` : ''}</div></label></li>`;
function paint(box, look) {
  shown = look;
  const waiting = look.status === 'waiting', things = [...look.added, ...look.moved, ...look.more].filter((x) => x.pending);
  if (look.status === 'looking') box.innerHTML = `<h2>${L.photos}</h2><p class="muted" aria-busy="true">${L.looking}</p>`;
  else if (look.status !== 'done') box.innerHTML = `<h2>${L.photos}</h2><p>${waiting ? L.lookWaits : L.lookFailed}</p><div class="actions">${act('look-again', L.lookNow, 'search')}${act('look-forget', L.dropThem, 'close')}</div>`;
  else {
    const fewer = look.same.filter((x) => typeof x.had === 'number' && x.seen < x.had).map((x) => L.fewer(esc(x.name), num(x.seen), num(x.had)));
    box.innerHTML = `<h2>${L.photos}</h2>${things.length ? `<form data-form="look"><ul class="list">${things.map(rowOf(look)).join('')}</ul><button type="submit" class="primary wide">${L.keepThese}</button></form>` : `<p>${L.allKnown}</p>`}
      ${look.missing.length ? `<p class="muted">${L.notSeen(look.missing.map((x) => esc(x.name)).join(', '))}</p>` : ''}${fewer.length ? `<p class="muted">${fewer.join('. ')}.</p>` : ''}${things.length ? '' : act('look-forget', L.close, '', 'wide')}`;
  }
}
/** Pinta lo último que se fotografió en este sitio y, mientras el ordenador lo mira, vuelve a preguntar. */
export async function load(v, still) {
  clearTimeout(timer);
  const box = document.getElementById('fotos');
  if (!box || !still()) return;
  const { looks } = await api(`${PATH}?place=${placeOf(v)}`).catch(() => ({ looks: [] }));
  if (!still() || !box.isConnected) return;
  const look = looks.find((x) => x.status !== 'done') || looks[0];
  box.hidden = !look;
  if (!look) return;
  paint(box, look);
  if (look.status === 'looking') timer = setTimeout(() => load(v, still), 1500);
  else if (look.status === 'done' && look.added.some((x) => x.pending && !x.cut) && (await cut(look).catch(() => [])).length) load(v, still);
}
export const again = () => api(`${PATH}/${shown.id}/again`, {});
export const forget = () => api(`${PATH}/${shown.id}/forget`, {});
/** Se guarda lo marcado y se descarta lo demás. */
export async function decide(form) {
  const keep = [...form.querySelectorAll('input:checked')].map((x) => x.value), discard = [...form.querySelectorAll('input:not(:checked)')].map((x) => x.value);
  await api(`${PATH}/${shown.id}/decide`, { keep, discard });
  await forget();
  return keep.length;
}
