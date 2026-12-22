// Fechas para mostrar y para escribir a mano (AAAA-MM-DD).
import { english, tr } from '../i18n';
import { daysBetween, parseDay, todayIso } from './maintenanceCore';

const SHORT = english ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] : ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

export function formatDay(value: string | null | undefined): string {
  const d = parseDay(value);
  return d ? `${d.d} ${SHORT[d.m - 1]} ${d.y}` : '—';
}

export function relativeDue(value: string | null | undefined, today = todayIso()): string {
  if (!parseDay(value)) return tr('sin fecha', 'no date');
  const n = daysBetween(today, String(value));
  if (n === 0) return tr('hoy', 'today');
  if (n === 1) return tr('mañana', 'tomorrow');
  if (n === -1) return tr('ayer', 'yesterday');
  return n > 0 ? tr(`en ${n} días`, `in ${n} days`) : tr(`hace ${-n} días`, `${-n} days ago`);
}

/** Valida lo escrito a mano: '' → null; fecha correcta → AAAA-MM-DD; si no, undefined (error). */
export function readDay(text: string): string | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const d = parseDay(t);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : undefined;
}

export function msFromDay(day: string): number {
  const d = parseDay(day)!;
  return new Date(d.y, d.m - 1, d.d, 12, 0).getTime();
}

export { todayIso };
