// Castellano o inglés según el idioma del navegador o del teléfono.
export const english = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('en');
export const tr = (es: string, en: string): string => (english ? en : es);
export const things = (n: number): string => (n === 1 ? tr('1 objeto', '1 item') : tr(`${n} objetos`, `${n} items`));
