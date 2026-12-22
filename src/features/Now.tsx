// Un valor con lo que se propone para él: lo que se quita, tachado; lo que entra, al lado.
import React from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import { shortPlace, tr } from '../i18n';
import { colors, type, web } from '../theme';
import { formatDay } from './dates';
import { pieces, placeUri, useChanges, type Change, type Piece } from './Proposals';

type Kind = 'item' | 'task' | 'kit' | 'room' | 'container';

/** Lo propuesto para una cosa, por su lugar dentro de ella (`name`, `card/brand`, `requests/<id>/quantity`…). `''` es la cosa entera. */
export function useNow(kind: Kind, id: string | null | undefined): Record<string, Change> {
  const all = useChanges();
  if (!id || !all.length) return {};
  const uri = placeUri(kind, id);
  return Object.fromEntries(all.filter((c) => c.uri === uri).map((c) => [c.path, c]));
}

/** El valor como se lee en pantalla. */
export function say(value: unknown, path = ''): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? tr('sí', 'yes') : tr('no', 'no');
  if (path === 'place') return shortPlace(String(value));
  if (/(_date|_until|next_due)$/.test(path) && typeof value === 'string') return formatDay(value);
  if (path.endsWith('price') && typeof value === 'number') return `${value.toLocaleString(undefined, { minimumFractionDigits: 2 })} €`;
  if (Array.isArray(value)) return value.map((x) => (x && typeof x === 'object' ? String((x as { name?: string }).name ?? '') : String(x))).filter(Boolean).join(', ');
  return typeof value === 'object' ? String((value as { name?: string }).name ?? '') : String(value);
}

/** Lo que cambia, en trozos. De una lista (etiquetas), solo lo que entra y lo que sale. */
function shift(change: Change): Piece[] {
  if (Array.isArray(change.before) && Array.isArray(change.after)) {
    const was = change.before.map((x) => say([x])), will = change.after.map((x) => say([x]));
    const all: Piece[] = [...was.map((x): Piece => ({ type: will.includes(x) ? 'same' : 'del', text: x })), ...will.filter((x) => !was.includes(x)).map((x): Piece => ({ type: 'ins', text: x }))];
    return all.flatMap((x, i): Piece[] => (i ? [{ type: 'same', text: ', ' }, x] : [x]));
  }
  return pieces(say(change.before, change.path), say(change.after, change.path)).filter((x) => x.text);
}

/** `change` sin definir: solo `children`. */
export function Now({ change, children, style, lines = 1 }: { change?: Change; children?: React.ReactNode; style?: TextStyle | TextStyle[]; lines?: number }) {
  if (!change) return <Text style={style} numberOfLines={lines || undefined}>{children}</Text>;
  const list = shift(change);
  return (
    <Text style={style} numberOfLines={lines ? lines + 1 : undefined}>
      {list.map((x, i) => <React.Fragment key={i}>{i && x.type === 'ins' && list[i - 1].type === 'del' && !/\s$/.test(list[i - 1].text) && !/^\s/.test(x.text) ? ' ' : ''}<Text style={x.type === 'del' ? styles.del : x.type === 'ins' ? styles.ins : undefined}>{x.text}</Text></React.Fragment>)}
    </Text>
  );
}

/** Debajo de un campo que se puede escribir: lo que se propone poner en él. */
export function NowUnder({ change }: { change?: Change }) {
  if (!change) return null;
  return <View style={styles.under}><Now change={change} style={styles.text} lines={0} /></View>;
}

export const styles = StyleSheet.create({
  del: { textDecorationLine: 'line-through', color: colors.textDim },
  ins: { color: colors.good, ...web({ backgroundColor: 'color-mix(in srgb, var(--hoard-bien) 16%, transparent)', borderRadius: 2 }) },
  text: { color: colors.text, fontSize: type.f2, lineHeight: 20 },
  under: { paddingTop: 4 },
});
