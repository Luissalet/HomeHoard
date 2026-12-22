// Home Assistant en HomeHoard: los dispositivos, las reglas y la conexión. Todo pasa por el servidor local
// (/api/settings y /api/ui/call), que es quien guarda el token y habla con la instancia.
import { lang } from '/t/_/textos.js';
import { api, esc } from '/t/_/comun.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
root.dataset.theme = 'dark';
try { if (localStorage.getItem('homehoard.theme') === 'light') root.dataset.theme = 'light'; } catch { /* sin almacenamiento */ }
root.lang = lang;
const PAGE = 100;
const L = lang === 'en' ? {
  back: 'Back to Settings', devices: 'Devices', rules: 'Rules', connection: 'Connection', findDevice: 'Name or identifier', domain: 'Kind', allDomains: 'All kinds', refresh: 'Refresh', more: 'Show more',
  callService: 'Call a service', service: 'Service', data: 'Data (JSON)', call: 'Call', lastChanges: 'Latest changes', when: 'When this changes', from: 'From', to: 'To', ruleName: 'Name', ruleNameHint: 'Front door open',
  notify: 'Notice', noticeTitle: 'Title', noticeTitleHint: 'The front door is open', noticeBody: 'Text', priority: 'Priority', low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent', cooldown: 'Seconds between notices',
  alsoCall: 'Service it also calls', active: 'Active', saveRule: 'Save rule', clear: 'Clear', address: 'Address', token: 'Long-lived token', tokenHelp: 'In Home Assistant: your profile › Security › Long-lived access tokens › Create token.',
  notifyFamily: 'Send the notices through the family notifications', save: 'Save', test: 'Test connection', notSet: 'Not connected yet', listening: 'Listening', deaf: 'Not receiving changes', ready: 'Connected', error: 'Error',
  saved: 'Saved', tokenSaved: 'Saved. Write another one to change it', tokenEmpty: 'It is kept on this computer', testing: 'Testing…', reached: (v, n) => `Connected to Home Assistant ${v}, ${n} devices`, unreachable: 'Home Assistant does not answer.',
  facts: { version: 'Version', home: 'Home', entities: 'Devices', rules: 'Rules', changes: 'Changes', error: 'Error' }, yesListening: 'arriving', noListening: 'not arriving',
  reading: 'Reading…', nothing: 'Nothing with that name.', shown: (n, t) => (n === t ? `${n} devices` : `${n} of ${t} devices`), turnOn: 'Turn on', turnOff: 'Turn off', makeRule: 'Rule', badJson: 'The data is not valid JSON.', badService: 'A service is written as light.turn_on.',
  called: (s, n) => `${s}: ${n} changed`, noRules: 'No rules yet.', fromTo: (a, b) => (a && b ? `from ${a} to ${b}` : a ? `from ${a}` : b ? `to ${b}` : 'any change'), notices: 'notifies', calls: (s) => `calls ${s}`, stopped: 'stopped',
  edit: 'Edit', tryIt: 'Try', remove: 'Delete', noChanges: 'No changes heard yet.', newRule: 'New rule', editRule: 'Edit rule', ran: 'Rule run', removed: 'Rule deleted', sure: 'Delete this rule?', ruleSaved: 'Rule saved',
} : {
  back: 'Volver a Ajustes', devices: 'Dispositivos', rules: 'Reglas', connection: 'Conexión', findDevice: 'Nombre o identificador', domain: 'Tipo', allDomains: 'Todos los tipos', refresh: 'Actualizar', more: 'Ver más',
  callService: 'Llamar a un servicio', service: 'Servicio', data: 'Datos (JSON)', call: 'Llamar', lastChanges: 'Últimos cambios', when: 'Cuando cambie', from: 'Desde', to: 'Hasta', ruleName: 'Nombre', ruleNameHint: 'Puerta de entrada abierta',
  notify: 'Aviso', noticeTitle: 'Título', noticeTitleHint: 'Se ha abierto la puerta de entrada', noticeBody: 'Texto', priority: 'Prioridad', low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente', cooldown: 'Segundos entre avisos',
  alsoCall: 'Servicio al que además llama', active: 'Activa', saveRule: 'Guardar regla', clear: 'Limpiar', address: 'Dirección', token: 'Token de larga duración', tokenHelp: 'En Home Assistant: tu perfil › Seguridad › Tokens de acceso de larga duración › Crear token.',
  notifyFamily: 'Mandar los avisos por las notificaciones de la familia', save: 'Guardar', test: 'Probar conexión', notSet: 'Sin conectar', listening: 'Escuchando', deaf: 'No llegan los cambios', ready: 'Conectado', error: 'Error',
  saved: 'Guardado', tokenSaved: 'Guardado. Escribe otro para cambiarlo', tokenEmpty: 'Se guarda en este ordenador', testing: 'Probando…', reached: (v, n) => `Conectado a Home Assistant ${v}, ${n} dispositivos`, unreachable: 'Home Assistant no contesta.',
  facts: { version: 'Versión', home: 'Casa', entities: 'Dispositivos', rules: 'Reglas', changes: 'Cambios', error: 'Error' }, yesListening: 'llegan', noListening: 'no llegan',
  reading: 'Leyendo…', nothing: 'No hay nada con ese nombre.', shown: (n, t) => (n === t ? `${n} dispositivos` : `${n} de ${t} dispositivos`), turnOn: 'Encender', turnOff: 'Apagar', makeRule: 'Regla', badJson: 'Los datos no son JSON válido.', badService: 'Un servicio se escribe como light.turn_on.',
  called: (s, n) => `${s}: ${n} cambiados`, noRules: 'Todavía no hay reglas.', fromTo: (a, b) => (a && b ? `de ${a} a ${b}` : a ? `desde ${a}` : b ? `a ${b}` : 'cualquier cambio'), notices: 'avisa', calls: (s) => `llama a ${s}`, stopped: 'parada',
  edit: 'Editar', tryIt: 'Probar', remove: 'Borrar', noChanges: 'Todavía no ha llegado ningún cambio.', newRule: 'Regla nueva', editRule: 'Editar regla', ran: 'Regla ejecutada', removed: 'Regla borrada', sure: '¿Borrar esta regla?', ruleSaved: 'Regla guardada',
};
for (const e of document.querySelectorAll('[data-t]')) e.textContent = L[e.dataset.t];
for (const e of document.querySelectorAll('[data-p]')) { e.placeholder = L[e.dataset.p]; if (e.type === 'search') e.setAttribute('aria-label', L[e.dataset.p]); }
for (const e of document.querySelectorAll('[data-a]')) e.setAttribute('aria-label', L[e.dataset.a]);
document.querySelector('.back').setAttribute('aria-label', L.back);

const tool = (name, args = {}) => api('/api/ui/call', { tool: name, arguments: args });
/** Un fallo sin el nombre de su clase. */
const plain = (text) => String(text || '').replace(/^\w*(Error|Exception): /, '');
function say(el, text, kind = '') { el.textContent = text || ''; el.className = `msg ${kind}`; }
/** «light.turn_on» en sus dos partes. */
function serviceOf(text) {
  const [domain, service, more] = text.trim().split('.');
  if (!domain || !service || more !== undefined) throw new Error(L.badService);
  return { domain, service };
}
function jsonOf(text) { try { return JSON.parse(text || '{}'); } catch { throw new Error(L.badJson); } }

// ------------------------------------------------------------------ pestañas y estado
const VIEWS = ['entities', 'rules', 'connection'];
function show(view) {
  for (const key of VIEWS) {
    $(`view-${key}`).hidden = key !== view;
    $(`tab-${key}`).classList.toggle('on', key === view);
    $(`tab-${key}`).setAttribute('aria-pressed', String(key === view));
  }
  if (view === 'entities') loadEntities(true);
  if (view === 'rules') loadRules();
  if (view === 'connection') loadConnection();
}
for (const key of VIEWS) $(`tab-${key}`).addEventListener('click', () => show(key));

function paintStatus(status) {
  const el = $('status');
  [el.textContent, el.className] = !status.configured ? [L.notSet, ''] : status.connected ? [L.listening, 'ok'] : status.last_error ? [L.deaf, 'bad'] : [L.ready, ''];
  el.title = plain(status.last_error) || status.url || '';
}
async function loadStatus(probe = false) {
  try {
    const status = await api('/api/homeassistant/status' + (probe ? '?probe=1' : ''));
    paintStatus(status);
    return status;
  } catch {
    $('status').textContent = L.error;
    $('status').className = 'bad';
    return null;
  }
}

// ------------------------------------------------------------------ conexión
async function loadConnection() {
  const settings = await api('/api/settings');
  $('ha-url').value = settings.ha_url || '';
  $('ha-token').value = '';
  $('ha-token').placeholder = settings.ha_token_set ? L.tokenSaved : L.tokenEmpty;
  $('ha-notify').checked = settings.ha_notify !== false;
  const status = await loadStatus(true);
  const rows = status?.configured ? [['version', status.version], ['home', status.location_name], ['entities', status.entities], ['rules', status.rules ?? 0], ['changes', status.connected ? L.yesListening : L.noListening],
    ['error', plain(status.error || status.last_error)]] : [];
  $('conn-info').innerHTML = rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<dt>${L.facts[k]}</dt><dd>${esc(v)}</dd>`).join('');
}
$('conn-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = { ha_url: $('ha-url').value.trim(), ha_notify: $('ha-notify').checked };
  const token = $('ha-token').value.trim();
  if (token) body.ha_token = token;
  try {
    await api('/api/settings', body);
    say($('conn-msg'), L.saved, 'ok');
    await loadConnection();
  } catch (err) { say($('conn-msg'), err.message, 'bad'); }
});
$('conn-test').addEventListener('click', async () => {
  say($('conn-msg'), L.testing);
  try {
    const status = await api('/api/homeassistant/status?probe=1');
    paintStatus(status);
    if (status.reachable) say($('conn-msg'), L.reached(status.version || '', status.entities), 'ok');
    else say($('conn-msg'), plain(status.error) || L.unreachable, 'bad');
    await loadConnection();
  } catch (err) { say($('conn-msg'), err.message, 'bad'); }
});

// ------------------------------------------------------------------ dispositivos
const SWITCHES = new Set(['light', 'switch', 'fan', 'input_boolean', 'siren', 'humidifier']);
const entState = { rows: [] };
function stateClass(state) {
  const value = String(state ?? '').toLowerCase();
  return value === 'unavailable' || value === 'unknown' ? 'bad' : value === 'off' || value === 'closed' ? 'off' : '';
}
function entityRow(e) {
  const can = SWITCHES.has(e.domain) && ['on', 'off'].includes(e.state);
  return `<li data-entity="${esc(e.entity_id)}"><div class="what"><span class="name">${esc(e.name)}</span><span class="id">${esc(e.entity_id)}</span></div>
    ${can ? '' : `<span class="state ${stateClass(e.state)}">${esc(e.state)}${e.unit ? ` ${esc(e.unit)}` : ''}</span>`}
    <div class="actions">${can ? `<button type="button" data-act="${e.state === 'on' ? 'turn_off' : 'turn_on'}">${e.state === 'on' ? L.turnOff : L.turnOn}</button>` : ''}<button type="button" class="plain" data-act="rule">${L.makeRule}</button></div></li>`;
}
async function loadEntities(reset = false) {
  const list = $('ent-list');
  if (reset) { entState.rows = []; if (!list.children.length) list.innerHTML = `<li class="empty">${L.reading}</li>`; }
  try {
    const answer = await tool('ha_list_entities', { q: $('ent-q').value.trim(), domain: $('ent-domain').value, limit: PAGE, offset: entState.rows.length, refresh: reset });
    entState.rows = entState.rows.concat(answer.entities);
    list.innerHTML = entState.rows.length ? entState.rows.map(entityRow).join('') : `<li class="empty">${L.nothing}</li>`;
    $('ent-count').textContent = entState.rows.length ? L.shown(entState.rows.length, answer.total) : '';
    $('ent-more').hidden = !answer.has_more;
    fillDomains(entState.rows);
  } catch (err) {
    list.innerHTML = `<li class="empty">${esc(err.message)}</li>`;
    $('ent-count').textContent = '';
    $('ent-more').hidden = true;
  }
}
function fillDomains(rows) {
  const select = $('ent-domain');
  const known = new Set([...select.options].map((o) => o.value));
  for (const domain of new Set(rows.map((r) => r.domain))) if (!known.has(domain)) select.add(new Option(domain, domain));
  $('known').innerHTML = rows.map((r) => `<option value="${esc(r.entity_id)}">${esc(r.name)}</option>`).join('');
}
let waiting = 0;
$('ent-q').addEventListener('input', () => { clearTimeout(waiting); waiting = setTimeout(() => loadEntities(true), 250); });
$('ent-domain').addEventListener('change', () => loadEntities(true));
$('ent-refresh').addEventListener('click', () => loadEntities(true));
$('ent-more').addEventListener('click', () => loadEntities(false));
$('ent-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const id = button.closest('li').dataset.entity, act = button.dataset.act;
  if (act === 'rule') { show('rules'); fillRuleForm({ entity_id: id, name: entState.rows.find((r) => r.entity_id === id)?.name }, true); $('rule-to').focus(); return; }
  button.disabled = true;
  try {
    await tool('ha_call_service', { domain: id.split('.')[0], service: act, data: { entity_id: id } });
    await loadEntities(true);
  } catch (err) { button.disabled = false; say($('svc-msg'), err.message, 'bad'); }
});
$('svc-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const answer = await tool('ha_call_service', { ...serviceOf($('svc-name').value), data: jsonOf($('svc-data').value) });
    say($('svc-msg'), L.called(answer.service, answer.count), 'ok');
    await loadEntities(true);
  } catch (err) { say($('svc-msg'), err.message, 'bad'); }
});

// ------------------------------------------------------------------ reglas
let rules = [];
function ruleRow(rule) {
  const does = [rule.notify_title ? L.notices : '', rule.service_domain ? L.calls(`${rule.service_domain}.${rule.service_name}`) : ''].filter(Boolean).join(', ');
  return `<li data-rule="${esc(rule.id)}" class="${rule.enabled ? '' : 'off'}"><div class="what"><span class="name">${esc(rule.name)}</span><span class="id">${esc([rule.entity_id, L.fromTo(rule.from_state, rule.to_state), does, rule.enabled ? '' : L.stopped].filter(Boolean).join(', '))}</span></div>
    <div class="actions"><button type="button" class="plain" data-act="edit">${L.edit}</button><button type="button" class="plain" data-act="run">${L.tryIt}</button><button type="button" class="plain danger" data-act="delete">${L.remove}</button></div></li>`;
}
async function loadRules() {
  const list = $('rule-list');
  try {
    const answer = await tool('ha_watch', { action: 'list' });
    paintStatus(answer.status || {});
    rules = answer.rules;
    list.innerHTML = rules.length ? rules.map(ruleRow).join('') : `<li class="empty">${L.noRules}</li>`;
    const events = await tool('ha_watch', { action: 'events', limit: 20 });
    $('events-msg').textContent = events.connected ? '' : plain(events.last_error) || L.deaf;
    $('event-list').innerHTML = events.events.length
      ? events.events.map((e) => `<li><div class="what"><span class="id">${esc(e.entity_id)}</span></div><span class="state">${esc(e.from)} → ${esc(e.to)}</span></li>`).join('')
      : `<li class="empty">${L.noChanges}</li>`;
  } catch (err) { list.innerHTML = `<li class="empty">${esc(err.message)}</li>`; }
}
function fillRuleForm(rule, fresh = !rule) {
  $('rule-id').value = rule?.id || '';
  $('rule-entity').value = rule?.entity_id || '';
  $('rule-from').value = rule?.from_state || '';
  $('rule-to').value = rule?.to_state || '';
  $('rule-name').value = rule?.name || '';
  $('rule-title').value = rule?.notify_title || '';
  $('rule-body').value = rule?.notify_body || '';
  $('rule-priority').value = rule?.priority || 'normal';
  $('rule-cooldown').value = rule?.cooldown_s ?? 60;
  $('rule-svc-name').value = rule?.service_domain ? `${rule.service_domain}.${rule.service_name}` : '';
  $('rule-svc-data').value = JSON.stringify(rule?.service_data || {});
  $('rule-enabled').checked = rule ? rule.enabled !== false : true;
  $('rule-form-title').textContent = fresh ? L.newRule : L.editRule;
}
$('rule-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const id = button.closest('li').dataset.rule, act = button.dataset.act;
  if (act === 'edit') { fillRuleForm(rules.find((r) => r.id === id)); $('rule-entity').focus(); return; }
  if (act === 'delete' && !confirm(L.sure)) return;
  try {
    await tool('ha_watch', act === 'run' ? { action: 'run', rule: id } : { action: 'delete', rule: id, confirm: true });
    say($('rule-msg'), act === 'run' ? L.ran : L.removed, 'ok');
    await loadRules();
  } catch (err) { say($('rule-msg'), err.message, 'bad'); }
});
$('rule-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const service = $('rule-svc-name').value.trim() ? serviceOf($('rule-svc-name').value) : { domain: '', service: '' };
    await tool('ha_watch', {
      action: 'save', ...($('rule-id').value ? { rule: $('rule-id').value } : {}), entity_id: $('rule-entity').value.trim(), from_state: $('rule-from').value.trim(), to_state: $('rule-to').value.trim(), name: $('rule-name').value.trim(),
      notify_title: $('rule-title').value.trim(), notify_body: $('rule-body').value.trim(), priority: $('rule-priority').value, cooldown_s: Number($('rule-cooldown').value || 0),
      service_domain: service.domain, service_name: service.service, service_data: jsonOf($('rule-svc-data').value), enabled: $('rule-enabled').checked,
    });
    say($('rule-msg'), L.ruleSaved, 'ok');
    fillRuleForm(null);
    await loadRules();
  } catch (err) { say($('rule-msg'), err.message, 'bad'); }
});
$('rule-cancel').addEventListener('click', () => { fillRuleForm(null); say($('rule-msg'), ''); });

fillRuleForm(null);
loadStatus().then((status) => show(status?.configured ? 'entities' : 'connection'));
setInterval(() => loadStatus(), 15000);
