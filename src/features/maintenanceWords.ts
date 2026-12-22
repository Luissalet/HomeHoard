// Lo que se lee de una tarea, en el idioma de la persona.
import { english } from '../i18n';
import { BASIS_LABEL as ES_BASIS, intervalText as esInterval } from './maintenanceCore';

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const BASIS_LABEL: typeof ES_BASIS = english ? { law: 'Legal duty', maker: 'Maker', advice: 'Advice' } : ES_BASIS;

export function intervalText(t: Parameters<typeof esInterval>[0]): string {
  if (!english) return esInterval(t);
  const every = (n: number, one: string, many: string) => (n === 1 ? `every ${one}` : `every ${n} ${many}`);
  const months = Number(t.every_months || 12);
  const text = t.every_days ? every(Number(t.every_days), 'day', 'days') : months % 12 === 0 ? every(months / 12, 'year', 'years') : every(months, 'month', 'months');
  return t.anchor_month ? `${text}, in ${MONTH[Number(t.anchor_month) - 1]}` : text;
}
