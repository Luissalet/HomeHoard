// Muebles y objetos de una habitación o de un mueble, en filas. En el ordenador, pulsar un objeto lo enseña en el panel.
import React from 'react';
import type { Container, ID, Item } from '../db/types';
import { things, tr } from '../i18n';
import { useWide } from '../theme';
import { NavRow } from '../ui/components';
import { ItemRow } from '../ui/ItemRow';
import { containerKindLabel, containerLineIcon } from '../ui/kinds';
import { ListTitle } from '../ui/Page';
import { dropOn, thing } from './houseGestures';
import { useItemActions } from './ItemActionsSheet';
import { placeUri, proposed } from './Proposals';

export function PlaceList({ boxes, items, boxesTitle, itemsTitle, chosen, onChoose, onOpenBox, onOpenItem, extra }: {
  boxes: { c: Container; count: number }[]; items: Item[]; boxesTitle: string; itemsTitle: string; chosen: ID | null; onChoose: (id: ID) => void;
  onOpenBox: (id: ID) => void; onOpenItem: (id: ID) => void; extra?: React.ReactNode;
}) {
  const wide = useWide();
  const actions = useItemActions();
  return (
    <>
      {boxes.length ? <ListTitle>{boxesTitle}</ListTitle> : null}
      {boxes.map(({ c, count }) => (
        <NavRow key={c.id} icon={containerLineIcon(c.kind)} title={c.name} onPress={() => onOpenBox(c.id)}
          mark={thing('container', c.id, c.name, { dataSet: { ...(proposed('*', placeUri('container', c.id)) as { dataSet?: object }).dataSet, ...dropOn('container', c.id) } })}
          subtitle={[c.name === containerKindLabel(c.kind) ? '' : containerKindLabel(c.kind), count ? things(count) : tr('vacío', 'empty')].filter(Boolean).join(', ')} />
      ))}
      {items.length ? <ListTitle>{itemsTitle}</ListTitle> : null}
      {items.map((it) => (
        <ItemRow key={it.id} mark={thing('item', it.id, it.name, proposed('*', placeUri('item', it.id)))} title={it.name} subtitle={it.description} quantity={it.quantity} photoUri={it.photo_uri} favorite={it.favorite === 1}
          chosen={wide ? chosen === it.id : undefined} onPress={() => (wide ? onChoose(it.id) : onOpenItem(it.id))} onOpen={() => onOpenItem(it.id)} onLongPress={() => actions.open(it.id)} onMore={wide ? undefined : () => actions.open(it.id)} />
      ))}
      {extra}
    </>
  );
}
