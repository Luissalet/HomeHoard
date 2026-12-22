// Los textos de las páginas de etiquetas, en español y en inglés. `?lang=en` o `?lang=es` fijan el idioma.
const asked = new URLSearchParams(location.search).get('lang');
try { if (asked === 'es' || asked === 'en') localStorage.setItem('homehoard.lang', asked); } catch { /* sin almacenamiento */ }
let saved = '';
try { saved = localStorage.getItem('homehoard.lang') || ''; } catch { /* sin almacenamiento */ }
export const lang = asked === 'es' || asked === 'en' ? asked : saved || (/^en\b/i.test(navigator.language || '') ? 'en' : 'es');
const es = lang === 'es';
const locale = es ? 'es-ES' : 'en-GB';
export const num = (v, digits) => new Intl.NumberFormat(locale, digits === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const day = (iso) => iso ? new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso + 'T12:00:00')) : '';
/** Un plazo como lo diría una persona: días, luego meses, luego años. */
export function days(n) {
  const unit = (v, one, many) => `${num(v)} ${v === 1 ? one : many}`;
  if (n < 60) return unit(n, es ? 'día' : 'day', es ? 'días' : 'days');
  if (n < 730) return unit(Math.floor(n / 30.4), es ? 'mes' : 'month', es ? 'meses' : 'months');
  return unit(Math.floor(n / 365), es ? 'año' : 'year', es ? 'años' : 'years');
}
const T = {
  es: {
    loading: 'Cargando…', failed: 'No ha salido', offline: 'No llego al ordenador. Comprueba que está encendido y que el móvil está en la misma red.', retry: 'Reintentar', close: 'Cerrar', undo: 'Deshacer', search: 'Buscar',
    unknown: 'Esa etiqueta no es de esta casa', unknownHelp: (c) => `No hay nada guardado con el código ${c}.`,
    home: 'Mi casa', findPlaceholder: 'Buscar una cosa o un sitio', nothing: 'No hay nada con ese nombre.', openFaults: 'Averías abiertas',
    read: 'Leer', broken: 'Se ha roto', store: 'Guardar en…', openFull: 'Abrir la ficha completa', changePhoto: 'Cambiar la foto', addPhoto: 'Añadir una foto',
    lent: (n) => `${n} en préstamo`, faults: 'Averías', maintenance: 'Mantenimiento', warranty: 'Garantía', manual: 'Manual', papers: 'Papeles', parts: 'Piezas para imprimir', card: 'Ficha', history: 'Historial', spares: 'Consumibles',
    model: 'Modelo', serial: 'N.º de serie', bought: 'Compra',
    noWarranty: 'Sin fecha de garantía.', warrantyUntil: (d) => `Hasta el ${d}`, warrantyEnded: (d) => `Terminó el ${d}`, left: (t) => `Quedan ${t}`,
    noDate: 'Sin fecha', late: (t) => `Hace ${t} que tocaba`, today: 'Toca hoy', inDays: (t) => `Dentro de ${t}`, lastDone: (d) => `Última vez ${d}`, done: 'Hecho', markedDone: 'Apuntado como hecho',
    brokenSince: (d) => `Desde el ${d}`, findPart: 'Buscar la pieza', order: 'Pedirla', fixed: 'Ya funciona', whatBroke: '¿Qué se ha roto?', note: 'Detalles', openFault: 'Abrir avería', whatToOrder: '¿Qué pieza?', orderHelp: 'Va a la lista de la compra con la marca y el modelo.', addToList: 'Añadir a la lista', ordered: 'En la lista de la compra', listDown: 'La lista de la compra no contesta: abre Cook Hoard en el ordenador.', howFixed: '¿Cómo se ha arreglado?', closeFault: 'Cerrar avería', faultClosed: 'Avería cerrada',
    step: { printed: 'Impresa', ordered: 'Pedida', fixed: 'Arreglada', reopened: 'Reabierta' },
    part: 'Pieza', print: 'Imprimir', printedOn: (d) => `Impresa el ${d}`, noParts: 'Ninguna vinculada.', searchParts: 'Buscar en Vulcan', addPart: 'Añadir otra', inVulcan: 'En la biblioteca de Vulcan', noModels: 'No hay ningún modelo con esas palabras.', isThis: 'Es esta', linked: 'Pieza vinculada', vulcanDown: 'Vulcan no contesta: ábrelo en el ordenador.', vulcanOff: 'La biblioteca de Vulcan está apagada: enciéndela en el ordenador.', noSlicer: 'Vulcan no encuentra ningún laminador: elígelo en sus ajustes.', sentToSlicer: (s) => `Abierta en ${s || 'el laminador'}, en el ordenador`, prepared: 'Impresión preparada en Vulcan',
    noPapers: 'No hay papeles.', kafkaDown: 'Kafka no contesta: ábrelo en el ordenador.', hubDown: 'El Hub no contesta: ábrelo en el ordenador.', paper: { invoice: 'Factura', receipt: 'Recibo', warranty: 'Garantía', manual: 'Manual', contract: 'Contrato' },
    openManual: 'Abrir el manual', manualSearch: 'Buscar en el manual', notInManual: 'El manual no lo menciona.', about: (q) => `Sobre «${q}»`, pageN: (n) => `Página ${n}`, original: 'Original', previous: 'Página anterior', next: 'Página siguiente', mark: 'Guardar esta página', unmark: 'Guardada', marked: 'La etiqueta abrirá por aquí', noPage: 'No hay más páginas.',
    inside: 'Dentro', loose: 'A la vista', containers: 'Muebles y cajas', collections: 'Colecciones', empty: 'Está vacío.', things: (n) => n === 1 ? '1 cosa' : `${num(n)} cosas`, isBroken: 'Averiado', isDue: 'Mantenimiento pendiente',
    putHere: 'Meter aquí', takeOut: 'Sacar', keepReading: 'Seguir leyendo', finish: 'Terminar', puttingIn: (n) => `Guardando en ${n}`, takingOut: 'Sacando cosas', nowInto: (n) => `Ahora se guarda en ${n}`, putIn: (a, b) => `${a}: guardado en ${b}`, takenOut: (a) => `${a}: fuera`, alreadyIn: (a, b) => `${a} ya estaba en ${b}`, readPlace: 'Leer la etiqueta del sitio', notAPlace: 'Esa etiqueta no es de un sitio.', readThings: 'Lee las cosas que sacas.',
    photos: 'Fotos', photosOf: (n) => `Fotos de ${n}`, photosHelp: 'Abre el cajón o la puerta, aparta lo que tape y haz una o varias fotos de cerca.', takeOne: 'Hacer una foto', anotherPhoto: 'Hacer otra', seeWhat: 'Ver qué hay', photoN: (n) => `Foto ${n}`, removePhoto: (n) => `Quitar la foto ${n}`,
    looking: 'Mirando las fotos…', lookWaits: 'Guardo las fotos hasta que se encienda el modelo que las mira.', lookFailed: 'No he podido mirar las fotos.', lookNow: 'Mirar ahora', dropThem: 'Descartarlas', keepThese: 'Guardar lo marcado', allKnown: 'Todo lo que se ve ya está apuntado.',
    comesFrom: (p) => `Estaba apuntado en ${p}`, moreThan: (a, b) => `Se ven ${a} y había ${b}`, fewer: (n, a, b) => `${n}: se ven ${a} de ${b}`, notSeen: (n) => `No se ve: ${n}`, keptHere: (n) => n === 1 ? '1 cosa guardada aquí' : `${n} cosas guardadas aquí`, nothingKept: 'No se ha guardado nada',
    blank: 'Etiqueta sin estrenar', blankHelp: 'Di qué es y quedará unida a este código.', wasOf: (n) => `Era de «${n}», que ya no está.`, name: 'Nombre', where: 'Dónde está', wherePlaceholder: 'Habitación, mueble o caja', create: 'Guardar', already: 'Ya la tengo apuntada', assigned: (n) => `Es de ${n}`,
    aim: 'Apunta a la etiqueta', takePhoto: 'Hacer una foto a la etiqueta', noCamera: 'Desde esta dirección el navegador no deja usar la cámara en directo. Haz una foto, o usa la cámara del móvil: abre los QR sola.', denied: 'El navegador no tiene permiso para usar la cámara.', typeCode: 'Escribir el código', notRead: 'No se lee ningún código en la foto. Acércate y evita los reflejos.', notOurs: 'Ese código no es de una etiqueta de la casa.', go: 'Abrir', torch: 'Luz',
    event: { added: () => 'Apuntada en el inventario', bought: (t, d) => ['Comprada', t && `en ${t}`, d && `por ${d}`].filter(Boolean).join(' '), moved: (t, d) => `${d ? `De ${d} a ` : 'A '}${t}`, done: (t, d) => t + (d ? ` (${d})` : ''), fault: (t) => `Avería: ${t}`, fixed: (t, d) => `Arreglado: ${t}${d ? ` (${d})` : ''}`, printed: (t, d) => `Pieza impresa: ${t}${d ? ` (${d})` : ''}`, lent: (t, d) => `Prestada a ${t}${d ? ` ${d}` : ''}`, returned: (t) => `Devuelta por ${t}` },
  },
  en: {
    loading: 'Loading…', failed: 'That did not work', offline: 'The computer cannot be reached. Check that it is on and the phone is on the same network.', retry: 'Try again', close: 'Close', undo: 'Undo', search: 'Search',
    unknown: 'That label is not from this home', unknownHelp: (c) => `Nothing is stored under ${c}.`,
    home: 'My home', findPlaceholder: 'Find a thing or a place', nothing: 'Nothing has that name.', openFaults: 'Open faults',
    read: 'Scan', broken: 'It broke', store: 'Put in…', openFull: 'Open the full card', changePhoto: 'Change the photo', addPhoto: 'Add a photo',
    lent: (n) => `${n} on loan`, faults: 'Faults', maintenance: 'Maintenance', warranty: 'Warranty', manual: 'Manual', papers: 'Papers', parts: 'Printable parts', card: 'Card', history: 'History', spares: 'Consumables',
    model: 'Model', serial: 'Serial number', bought: 'Bought',
    noWarranty: 'No warranty date.', warrantyUntil: (d) => `Until ${d}`, warrantyEnded: (d) => `Ended on ${d}`, left: (t) => `${t} left`,
    noDate: 'No date', late: (t) => `${t} late`, today: 'Due today', inDays: (t) => `In ${t}`, lastDone: (d) => `Last done ${d}`, done: 'Done', markedDone: 'Marked as done',
    brokenSince: (d) => `Since ${d}`, findPart: 'Find the part', order: 'Order it', fixed: 'It works again', whatBroke: 'What broke?', note: 'Details', openFault: 'Open fault', whatToOrder: 'Which part?', orderHelp: 'It goes on the shopping list with the make and model.', addToList: 'Add to the list', ordered: 'On the shopping list', listDown: 'The shopping list is not answering: open Cook Hoard on the computer.', howFixed: 'How was it fixed?', closeFault: 'Close fault', faultClosed: 'Fault closed',
    step: { printed: 'Printed', ordered: 'Ordered', fixed: 'Fixed', reopened: 'Reopened' },
    part: 'Part', print: 'Print', printedOn: (d) => `Printed ${d}`, noParts: 'None linked.', searchParts: 'Search in Vulcan', addPart: 'Add another', inVulcan: 'In Vulcan’s library', noModels: 'No model has those words.', isThis: 'This one', linked: 'Part linked', vulcanDown: 'Vulcan is not answering: open it on the computer.', vulcanOff: 'Vulcan’s library is off: turn it on from the computer.', noSlicer: 'Vulcan finds no slicer: choose one in its settings.', sentToSlicer: (s) => `Open in ${s || 'the slicer'} on the computer`, prepared: 'Print prepared in Vulcan',
    noPapers: 'No papers.', kafkaDown: 'Kafka is not answering: open it on the computer.', hubDown: 'The Hub is not answering: open it on the computer.', paper: { invoice: 'Invoice', receipt: 'Receipt', warranty: 'Warranty', manual: 'Manual', contract: 'Contract' },
    openManual: 'Open the manual', manualSearch: 'Search the manual', notInManual: 'The manual does not mention it.', about: (q) => `About “${q}”`, pageN: (n) => `Page ${n}`, original: 'Original', previous: 'Previous page', next: 'Next page', mark: 'Keep this page', unmark: 'Kept', marked: 'The label will open here', noPage: 'No more pages.',
    inside: 'Inside', loose: 'Out in the room', containers: 'Furniture and boxes', collections: 'Collections', empty: 'It is empty.', things: (n) => n === 1 ? '1 thing' : `${num(n)} things`, isBroken: 'Broken', isDue: 'Maintenance due',
    putHere: 'Put things here', takeOut: 'Take out', keepReading: 'Keep scanning', finish: 'Finish', puttingIn: (n) => `Putting into ${n}`, takingOut: 'Taking things out', nowInto: (n) => `Now going into ${n}`, putIn: (a, b) => `${a}: put in ${b}`, takenOut: (a) => `${a}: out`, alreadyIn: (a, b) => `${a} was already in ${b}`, readPlace: 'Scan the label of the place', notAPlace: 'That label is not a place.', readThings: 'Scan the things you take out.',
    photos: 'Photos', photosOf: (n) => `Photos of ${n}`, photosHelp: 'Open the drawer or the door, move what is in the way and take one or several close photos.', takeOne: 'Take a photo', anotherPhoto: 'Take another', seeWhat: 'See what is there', photoN: (n) => `Photo ${n}`, removePhoto: (n) => `Remove photo ${n}`,
    looking: 'Looking at the photos…', lookWaits: 'Keeping the photos until the model that reads them is on.', lookFailed: 'I could not look at the photos.', lookNow: 'Look now', dropThem: 'Discard them', keepThese: 'Save the ticked ones', allKnown: 'Everything in the photos is already written down.',
    comesFrom: (p) => `It was written down in ${p}`, moreThan: (a, b) => `${a} seen and there were ${b}`, fewer: (n, a, b) => `${n}: ${a} of ${b} seen`, notSeen: (n) => `Not seen: ${n}`, keptHere: (n) => n === 1 ? '1 thing saved here' : `${n} things saved here`, nothingKept: 'Nothing was saved',
    blank: 'Unused label', blankHelp: 'Say what it is and this code will belong to it.', wasOf: (n) => `It was on “${n}”, which is gone.`, name: 'Name', where: 'Where it is', wherePlaceholder: 'Room, furniture or box', create: 'Save', already: 'I already have it here', assigned: (n) => `It is on ${n}`,
    aim: 'Point at the label', takePhoto: 'Take a photo of the label', noCamera: 'The browser does not allow the live camera at this address. Take a photo, or use the phone’s own camera: it opens QR codes by itself.', denied: 'The browser is not allowed to use the camera.', typeCode: 'Type the code', notRead: 'No code can be read in the photo. Get closer and avoid reflections.', notOurs: 'That code is not one of the labels of this home.', go: 'Open', torch: 'Light',
    event: { added: () => 'Added to the inventory', bought: (t, d) => ['Bought', t && `at ${t}`, d && `for ${d}`].filter(Boolean).join(' '), moved: (t, d) => `${d ? `From ${d} to ` : 'To '}${t}`, done: (t, d) => t + (d ? ` (${d})` : ''), fault: (t) => `Fault: ${t}`, fixed: (t, d) => `Fixed: ${t}${d ? ` (${d})` : ''}`, printed: (t, d) => `Part printed: ${t}${d ? ` (${d})` : ''}`, lent: (t, d) => `Lent to ${t}${d ? ` ${d}` : ''}`, returned: (t) => `Returned by ${t}` },
  },
};
export const L = T[lang];
/** Para la página del ordenador, que trae sus propios textos. */
export const pick = (texts) => texts[lang];
