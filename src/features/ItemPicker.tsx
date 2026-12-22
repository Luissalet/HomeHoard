// Elegir un objeto del inventario: se escribe y se pulsa.
import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { useData } from '../db/provider';
import type { ID } from '../db/types';
import { tr } from '../i18n';
import { Input, NavRow } from '../ui/components';
import { Dialog } from '../ui/Dialog';
import { Note } from '../ui/Page';

export function ItemPicker({ title, visible, onClose, onPick }: { title: string; visible: boolean; onClose: () => void; onPick: (id: ID) => void }) {
  const data = useData();
  const [text, setText] = useState('');
  const found = useQuery({ queryKey: ['itemPicker', text], enabled: visible, placeholderData: (previous) => previous, queryFn: () => data.searchItems(text) });
  return (
    <Dialog title={title} visible={visible} onClose={onClose}>
      <Input autoFocus accessibilityLabel={tr('Buscar un objeto', 'Find an item')} placeholder={tr('Nombre, etiqueta o sitio', 'Name, tag or place')} value={text} onChangeText={setText} />
      {(found.data ?? []).slice(0, 12).map((x) => <NavRow key={x.id} title={x.name} subtitle={x.containerName ? `${x.roomName} › ${x.containerName}` : x.roomName} onPress={() => { onPick(x.id); onClose(); }} />)}
      {found.data && !found.data.length ? <Note>{tr('Nada con ese nombre.', 'Nothing with that name.')}</Note> : null}
    </Dialog>
  );
}
