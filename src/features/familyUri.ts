// Family addresses and the local endpoints used by the shared elements.
export const FAMILY_RELATED_PATH = '/api/family/related';
export const FAMILY_RELATED_SCRIPT = '/api/family/related.js';
export const FAMILY_OPEN_PATH = '/api/family/open';
export const FAMILY_LINKS_SCRIPT = '/api/family/uri-links.js';

export const itemUri = (id: string): string => `hoard://homehoard/item/${encodeURIComponent(id)}`;

/** A single family address, optionally with a locator. */
export const isFamilyRef = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^hoard:\/\/[a-z0-9][a-z0-9_-]*\/[^/\s]+\/\S+$/.test(value.trim());
export const containsFamilyRef = (text: string): boolean =>
  /hoard:\/\/[a-z0-9][a-z0-9_-]*\/[^/\s]+\/[^\s]+/.test(text);

export const familyLanguage = (lang?: string): 'es' | 'en' =>
  /^en(?:-|$)/i.test(lang || '') ? 'en' : 'es';

export const familyText = {
  es: { arrived: 'Abierto desde la familia: ', missing: 'Este elemento ya no está', back: 'Volver a la lista',
    error: 'No se ha podido cargar el elemento', retry: 'Reintentar', related: 'Relacionado', slow: 'Sigue buscando…' },
  en: { arrived: 'Opened from the family: ', missing: 'This item is no longer available', back: 'Back to list',
    error: 'Could not load the item', retry: 'Retry', related: 'Related', slow: 'Still looking…' },
};

export function isWebManual(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}
