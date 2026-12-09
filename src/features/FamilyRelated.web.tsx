// «Relacionado en la familia» en la ficha de un objeto y «enlaces de la familia» para sus referencias, en la web que
// sirve el ordenador. Los dos elementos son los comunes de la familia y los sirve el propio servidor de HomeHoard, que
// es quien pregunta a la memoria central: construye la consulta con el nombre guardado del objeto y nada más, en la
// esfera personal. La página solo envía la dirección del objeto. Con la casa de ejemplo o sin conexión con el
// ordenador no se pregunta nada.
import React, { useEffect } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { getServerSync } from '../db/serverSync';
import type { ID } from '../db/types';
import { useSyncStatus } from '../db/useSync';
import { colors } from '../theme';
import { FAMILY_LINKS_SCRIPT, FAMILY_OPEN_PATH, FAMILY_RELATED_PATH, FAMILY_RELATED_SCRIPT, isFamilyRef, itemUri } from './familyUri';

// Los dos scripts los sirve el servidor en marcha (no forman parte del paquete de la web): se cargan como módulos de la
// página, una sola vez. Si el servidor no los tiene, la etiqueta falla en silencio y no se dibuja nada.
const loaded = new Set<string>();
function load(src: string): void {
  if (loaded.has(src) || typeof document === 'undefined') return;
  loaded.add(src);
  const tag = document.createElement('script');
  tag.type = 'module';
  tag.src = src;
  tag.onerror = () => { loaded.delete(src); tag.remove(); };
  document.head.appendChild(tag);
}

/** Los elementos comunes se pintan con las variables --hoard-*: aquí toman los colores de la casa (claro u oscuro). */
const familyTheme = (): Record<string, string> => ({
  '--hoard-accent': colors.accent, '--hoard-accent-soft': colors.surface2, '--hoard-accent-line': colors.border,
  '--hoard-text': colors.text, '--hoard-text-dim': colors.textDim, '--hoard-text-muted': colors.textDim,
  '--hoard-border': colors.border, '--hoard-surface': colors.surface, '--hoard-elevated': colors.surface, '--hoard-hover': colors.surface2,
});

function useServer(): ((path: string) => string) | null {
  const sync = useSyncStatus();
  const server = sync.mode === 'online' ? getServerSync() : null;
  return server ? (path) => server.url(path) : null;
}

export function FamilyRelated({ itemId }: { itemId: ID }) {
  const url = useServer();
  const script = url ? url(FAMILY_RELATED_SCRIPT) : null;
  useEffect(() => { if (script) load(script); }, [script]);
  if (!url) return null;
  return React.createElement('hoard-related', { uri: itemUri(itemId), endpoint: url(FAMILY_RELATED_PATH), lang: 'es', limit: '6', style: familyTheme() });
}

export function FamilyRef({ value, style }: { value: string; style?: StyleProp<TextStyle> }) {
  const url = useServer();
  const linked = !!url && isFamilyRef(value);
  const script = linked && url ? url(FAMILY_LINKS_SCRIPT) : null;
  useEffect(() => { if (script) load(script); }, [script]);
  if (!linked || !url) return <Text style={style} selectable>{value}</Text>;
  return React.createElement('hoard-links', { key: value, endpoint: url(FAMILY_OPEN_PATH), lang: 'es', style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere', ...familyTheme() } }, value.trim());
}