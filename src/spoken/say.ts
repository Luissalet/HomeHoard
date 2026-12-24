// Las pantallas se escriben en castellano. Con el navegador o el móvil en inglés, cada frase se busca en lang-en.ts
// camino de la pantalla: el JSX de la app se hace por esta carpeta (`jsxImportSource` en babel.config.js). Lo que
// escribió la persona solo cambia si es exactamente una de esas frases.
import { english, said } from '../i18n';
import { EN, PATTERNS } from './lang-en';

const filled = english
  ? PATTERNS.map(([es, en]) => ({ es: new RegExp(`^${es.split('{}').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]*?)')}$`), en }))
  : [];

export function say(text: string): string {
  if (!english) return text;
  const bare = text.replace(/\s+/g, ' ').trim();
  if (!bare) return text;
  const around = (words: string) => (/^\s/.test(text) ? ' ' : '') + words + (/\s$/.test(text) ? ' ' : '');
  if (Object.prototype.hasOwnProperty.call(EN, bare)) return around(EN[bare]);
  if (said(bare) !== bare) return around(said(bare));   // lo que contesta el servidor
  for (const { es, en } of filled) {
    const found = es.exec(bare);
    if (!found) continue;
    let next = 1;
    return around(en.replace(/\{(\d*)\}/g, (_, n: string) => found[n ? Number(n) : next++] ?? ''));
  }
  return text;
}

const SPOKEN = ['title', 'label', 'placeholder', 'accessibilityLabel', 'accessibilityHint', 'message', 'hint', 'missingLabel', 'confirmLabel', 'text', 'subtitle', 'aria-label'];
const child = (value: unknown): unknown => (typeof value === 'string' ? say(value) : Array.isArray(value) ? value.map(child) : value);

export function spoken(props: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!english || !props) return props;
  const shown: Record<string, unknown> = { ...props };
  for (const name of SPOKEN) if (typeof shown[name] === 'string') shown[name] = say(shown[name] as string);
  if (shown.options && typeof shown.options === 'object' && !Array.isArray(shown.options)) {   // el título de una pantalla
    const options = shown.options as Record<string, unknown>;
    if (typeof options.title === 'string') shown.options = { ...options, title: say(options.title) };
  }
  if ('children' in shown) shown.children = child(shown.children);
  return shown;
}
