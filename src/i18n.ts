// Castellano o inglés según el idioma del navegador o del teléfono.
export const english = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('en');
export const tr = (es: string, en: string): string => (english ? en : es);
/** Lo que dicen en castellano el servidor y la copia local, dicho en inglés cuando toca. */
const SAID: Record<string, string> = {
  'El Hoard Hub no responde: abre el Hub para hablar con Kafka.': 'Hoard Hub does not answer: open it to talk to Kafka.',
  "Kafka's Hoard no responde: ábrelo para ver tus papeles.": "Kafka's Hoard does not answer: open it to see your papers.",
  "El Hub no conoce Kafka's Hoard.": "The Hub does not know Kafka's Hoard.",
  "Esta versión de Kafka's Hoard no tiene esa función: actualízala.": "This version of Kafka's Hoard cannot do that: update it.",
  "Kafka's Hoard necesita la versión 0.2 o posterior para guardar los avisos de mantenimiento.": "Kafka's Hoard needs version 0.2 or later to keep the maintenance reminders.",
  'El Hub no acepta el token de HomeHoard.': 'The Hub does not accept the token of HomeHoard.',
  'Kafka devolvió un error.': 'Kafka returned an error.',
  'El Hoard Hub no responde: ábrelo para enviar la casa a Vulcan.': 'Hoard Hub does not answer: open it to send the house to Vulcan.',
  'Sin conexión con el ordenador. Abre el servidor de HomeHoard (python bridge/server.py).': 'No connection to the computer.',
  'sin conexión con el ordenador': 'no connection to the computer',
  'La casa de ejemplo no se guarda en el ordenador. Empieza con tu casa.': 'The example home is not saved on the computer. Start with your own.',
  'No se pudo guardar en el ordenador.': 'It could not be saved on the computer.',
  'La copia supera el espacio disponible del navegador; no se ha restaurado': 'The backup does not fit in the browser; nothing was restored',
  'Las fotos van en JPEG, PNG o WebP.': 'Photos have to be JPEG, PNG or WebP.',
  'Una de las fotos no se puede leer.': 'One of the photos cannot be read.',
  'Esas fotos ya no están.': 'Those photos are gone.',
  'No encontrado': 'Not found',
};
export const said = (message: string): string => (english ? SAID[message] ?? message : message);
export const things = (n: number): string => (n === 1 ? tr('1 objeto', '1 item') : tr(`${n} objetos`, `${n} items`));
/** Una ruta del servidor (casa › planta › habitación › mueble…) sin la casa ni la planta, y como mucho sus dos últimos tramos. */
export const shortPlace = (path: string): string => { const all = path.split(' › '); return (all.length > 2 ? all.slice(2) : all).slice(-2).join(' › '); };
