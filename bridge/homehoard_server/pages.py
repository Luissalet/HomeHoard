"""The import page (/importar): a phone backup is merged into the home kept on this computer. And the one shown while the web app is not built."""

IMPORT_PAGE = """<!doctype html><html lang="es" data-hoard-app="homehoard" data-theme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>HomeHoard, importar una copia</title>
<link rel="icon" type="image/png" href="/icon.png"><link rel="stylesheet" href="/t/_/estilo.css">
<style>#bar{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 12px;background:var(--alza);border-bottom:1px solid var(--linea)}#bar h1{font-size:15px}#bar a{width:28px;padding:0}main{display:grid;gap:12px;max-width:520px;padding:16px;justify-items:start}input[type=file]{padding:8px}.bad{color:var(--peligro)}.ok{color:var(--bien)}code{padding:1px 5px;border-radius:3px;background:var(--pozo);font:12px ui-monospace,Consolas,monospace}@media(max-width:720px){body{font-size:16px;line-height:23px}button,.button,input{min-height:44px}#bar a{width:36px}main{justify-items:stretch}}</style>
<script>try{if(localStorage.getItem('homehoard.theme')==='light')document.documentElement.dataset.theme='light'}catch{}</script>
<header id="bar"><a class="button plain" href="/settings" aria-label="Volver a Ajustes"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></a><h1></h1></header>
<main><p id="about"></p><p id="status" class="muted"></p><label><span id="choose"></span><input id="file" type="file" accept=".json,application/json"></label><button id="upload" class="primary" type="button"></button><p id="message" role="status"></p></main>
<script type="module">
import { lang } from '/t/_/textos.js';
import { api } from '/t/_/comun.js';
const $ = (id) => document.getElementById(id), tr = (es, en) => (lang === 'en' ? en : es);
document.documentElement.lang = lang;
document.querySelector('h1').textContent = tr('Importar una copia', 'Import a backup');
document.querySelector('#bar a').setAttribute('aria-label', tr('Volver a Ajustes', 'Back to Settings'));
$('about').textContent = tr('La copia se junta con la casa de este ordenador: de cada cosa queda el cambio más reciente, y las fotos que ya hay no se borran.', 'The backup is merged with the home on this computer: the latest change of each thing stays, and the photos already here are kept.');
$('choose').textContent = tr('Copia exportada desde HomeHoard', 'Backup exported from HomeHoard');
$('upload').textContent = tr('Importar', 'Import');
const say = (text, kind) => { $('message').textContent = text; $('message').className = kind; };
async function refresh() {
  const s = await api('/api/status');
  $('status').textContent = s.ready ? tr(`En este ordenador hay ${s.items} ${s.items === 1 ? 'objeto' : 'objetos'}.`, `There ${s.items === 1 ? 'is 1 item' : `are ${s.items} items`} on this computer.`) : tr('En este ordenador todavía no hay objetos.', 'There are no items on this computer yet.');
}
$('upload').onclick = async () => {
  const file = $('file').files[0];
  if (!file) return say(tr('Elige primero la copia.', 'Choose the backup first.'), 'bad');
  try {
    let copy;
    try { copy = JSON.parse(await file.text()); } catch { throw new Error(tr('Ese archivo no es una copia de HomeHoard.', 'That file is not a HomeHoard backup.')); }
    const done = await api('/api/import', copy);
    say(tr(`Importada: ${done.applied} cambios nuevos y ${done.ignored} que ya estaban.`, `Imported: ${done.applied} new changes and ${done.ignored} already here.`), 'ok');
    await refresh();
  } catch (e) { say(e.message, 'bad'); }
};
refresh().catch((e) => say(e.message, 'bad'));
</script></html>"""

NO_WEB_PAGE = """<!doctype html><html lang="es" data-hoard-app="homehoard" data-theme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>HomeHoard</title>
<link rel="icon" type="image/png" href="/icon.png"><link rel="stylesheet" href="/t/_/estilo.css">
<style>#bar{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 12px;background:var(--alza);border-bottom:1px solid var(--linea)}#bar h1{font-size:15px}#bar a{width:28px;padding:0}main{display:grid;gap:12px;max-width:520px;padding:16px;justify-items:start}input[type=file]{padding:8px}.bad{color:var(--peligro)}.ok{color:var(--bien)}code{padding:1px 5px;border-radius:3px;background:var(--pozo);font:12px ui-monospace,Consolas,monospace}@media(max-width:720px){body{font-size:16px;line-height:23px}button,.button,input{min-height:44px}#bar a{width:36px}main{justify-items:stretch}}</style>
<script>try{if(localStorage.getItem('homehoard.theme')==='light')document.documentElement.dataset.theme='light'}catch{}</script>
<header id="bar"><h1>HomeHoard</h1></header>
<main><p>Falta compilar la aplicación web. En la carpeta de HomeHoard, ejecuta <code>npm install</code> y <code>npm run build:web</code>, y vuelve a cargar esta página.</p><p class="muted" lang="en">The web app is not built yet. Run <code>npm install</code> and <code>npm run build:web</code> in the HomeHoard folder and reload this page.</p><a class="button" href="/importar">Importar una copia</a></main></html>"""
