// Direcciones de la familia para los elementos de la casa: la URI con la que el resto de aplicaciones nombra un objeto
// y las rutas del servidor propio que sirven «Relacionado en la familia» y los «enlaces de la familia».
export const FAMILY_RELATED_PATH = '/api/family/related';
export const FAMILY_RELATED_SCRIPT = '/api/family/related.js';
export const FAMILY_OPEN_PATH = '/api/family/open';
export const FAMILY_LINKS_SCRIPT = '/api/family/uri-links.js';

export const itemUri = (id: string): string => `hoard://homehoard/item/${encodeURIComponent(id)}`;

/** ¿Es una referencia de la familia (hoard://app/tipo/id)? */
export const isFamilyRef = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^hoard:\/\/[a-z0-9][a-z0-9_-]*\/[^/\s]+\/\S+$/.test(value.trim());