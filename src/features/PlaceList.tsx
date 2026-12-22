// Muebles y objetos de una habitación o de un mueble, en filas. En el ordenador, pulsar un objeto lo enseña en el panel.
import { Ionicons } from '../ui/Icon';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useData } from '../db/provider';
import type { Container, ID, Item } from '../db/types';
import { things, tr } from '../i18n';
import { colors, size, space, type, useWide } from '../theme';
import { merge, NavRow } from '../ui/components';
import { ItemRow } from '../ui/ItemRow';
import { containerKindLabel, containerLineIcon } from '../ui/kinds';
import { ListTitle } from '../ui/Page';
import { dropOn, thing } from './houseGestures';
import { useItemActions } from './ItemActionsSheet';
import { say, styles as marks } from './Now';
import { cropUrl } from './lookApi';
import { placeUri, proposed, useChanges, type Change } from './Proposals';

/** Una cosa que se propone guardar aquí: nueva, o traída de otro sitio. */
function Arriving({ change, photo }: { change: Change; photo?: string }) {
  const fresh = change.op === 'insert';
  const doc = (fresh ? change.after : null) as { name?: string; quantity?: number; note?: string; tags?: string[] } | null;
  const wide = useWide();
  const data = useData();
  const id = decodeURIComponent(change.uri.split('/').pop() ?? '');
  const moved = useQuery({ queryKey: ['item', id], enabled: !fresh, queryFn: () => data.getItem(id) });
  const name = doc?.name ?? moved.data?.name ?? '';
  const n = doc?.quantity ?? moved.data?.quantity ?? 1;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} style={styles.row} {...merge(proposed(fresh ? '*' : 'place', change.uri), 'lookRow')}>
      {photo ? <Image source={{ uri: photo }} style={wide ? styles.thumb : styles.thumbBig} contentFit="cover" /> : <Ionicons name="add" size={16} color={colors.good} />}
      <Text style={[styles.name, marks.ins]} numberOfLines={1}>{n > 1 ? `${name} ×${n}` : name}</Text>
      <Text style={styles.from} numberOfLines={1}>{fresh ? [doc?.note, doc?.tags?.join(', ')].filter(Boolean).join(', ') : tr(`viene de ${say(change.before, 'place')}`, `from ${say(change.before, 'place')}`)}</Text>
    </Pressable>
  );
}

export function PlaceList({ boxes, items, here, photos, boxesTitle, itemsTitle, chosen, onChoose, onOpenBox, onOpenItem, extra }: {
  /** El final de la ruta de este sitio («Trastero › Estantería»), para saber qué propuestas traen cosas aquí. */
  here: string;
  /** Los objetos nuevos que traen su trozo de foto. */
  photos?: Set<string>;
  boxes: { c: Container; count: number }[]; items: Item[]; boxesTitle: string; itemsTitle: string; chosen: ID | null; onChoose: (id: ID) => void;
  onOpenBox: (id: ID) => void; onOpenItem: (id: ID) => void; extra?: React.ReactNode;
}) {
  const wide = useWide();
  const actions = useItemActions();
  const changes = useChanges();
  const goes = (path: unknown) => typeof path === 'string' && (path === here || path.endsWith(` › ${here}`));
  const coming = changes.filter((c) => c.uri.startsWith('hoard://homehoard/item/') && (c.op === 'insert' && !c.path ? goes((c.after as { place?: string } | null)?.place) : c.path === 'place' && goes(c.after) && !items.some((x) => placeUri('item', x.id) === c.uri)));
  const arriving = coming.filter((c, i) => coming.findIndex((x) => x.uri === c.uri) === i); // dos propuestas pueden traer la misma cosa
  const nowOf = (id: ID) => Object.fromEntries(changes.filter((c) => c.uri === placeUri('item', id)).map((c) => [c.path, c]));
  return (
    <>
      {boxes.length ? <ListTitle>{boxesTitle}</ListTitle> : null}
      {boxes.map(({ c, count }) => (
        <NavRow key={c.id} icon={containerLineIcon(c.kind)} title={c.name} onPress={() => onOpenBox(c.id)}
          mark={thing('container', c.id, c.name, { dataSet: { ...(proposed('*', placeUri('container', c.id)) as { dataSet?: object }).dataSet, ...dropOn('container', c.id) } })}
          subtitle={[c.name === containerKindLabel(c.kind) ? '' : containerKindLabel(c.kind), count ? things(count) : tr('vacío', 'empty')].filter(Boolean).join(', ')} />
      ))}
      {items.length || arriving.length ? <ListTitle>{itemsTitle}</ListTitle> : null}
      {items.map((it) => (
        <ItemRow key={it.id} now={nowOf(it.id)} mark={thing('item', it.id, it.name, proposed('*', placeUri('item', it.id)))} title={it.name} subtitle={it.description} quantity={it.quantity} photoUri={it.photo_uri} favorite={it.favorite === 1}
          chosen={wide ? chosen === it.id : undefined} onPress={() => (wide ? onChoose(it.id) : onOpenItem(it.id))} onOpen={() => onOpenItem(it.id)} onLongPress={() => actions.open(it.id)} onMore={wide ? undefined : () => actions.open(it.id)} />
      ))}
      {arriving.map((c) => <Arriving key={c.id} change={c} photo={photos?.has(c.uri.split('/').pop() ?? '') ? cropUrl(c.uri.split('/').pop()!) : undefined} />)}
      {extra}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(2.5), minHeight: size.row, paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  thumb: { width: 22, height: 22, borderRadius: 3 },
  thumbBig: { width: 34, height: 34, borderRadius: 4 },
  name: { flexShrink: 1, fontSize: type.f2, fontWeight: '500' },
  from: { flex: 1, minWidth: 0, color: colors.textDim, fontSize: type.f1 },
});
