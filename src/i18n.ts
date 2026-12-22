// Castellano o inglés según el idioma del navegador o del teléfono.
export const english = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('en');
export const tr = (es: string, en: string): string => (english ? en : es);
export const things = (n: number): string => (n === 1 ? tr('1 objeto', '1 item') : tr(`${n} objetos`, `${n} items`));
/** Una ruta del servidor (casa › planta › habitación › mueble…) sin la casa ni la planta, y como mucho sus dos últimos tramos. */
export const shortPlace = (path: string): string => { const all = path.split(' › '); return (all.length > 2 ? all.slice(2) : all).slice(-2).join(' › '); };
