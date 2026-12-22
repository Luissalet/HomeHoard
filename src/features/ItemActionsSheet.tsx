// Acciones rápidas de un objeto: cantidad, sitio, favorito y eliminar (con deshacer). En una lista se abren con una pulsación
// larga o con «⋯»; en el ordenador son también el panel de detalle.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import React, { createContext, useCallback, useContext, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import type { ID } from '../db/types';
import { tr } from '../i18n';
import { colors, radius, space, type, useWide, web } from '../theme';
import { Button, IconButton, Stepper } from '../ui/components';
import { Field } from '../ui/form';
import { MoreMenu } from '../ui/Menu';
import { Block, Datum, Dim } from '../ui/Page';
import { useToast } from '../ui/ToastProvider';
import { LocationPicker, type LocationValue } from './LocationPicker';

interface ItemActionsApi { open: (itemId: ID) => void }
const Ctx = createContext<ItemActionsApi | null>(null);
export const useItemActions = (): ItemActionsApi => {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useItemActions() debe usarse dentro de <ItemActionsProvider>');
  return ctx;
};

export function ItemActionsProvider({ children }: { children: React.ReactNode }) {
  const [itemId, setItemId] = useState<ID | null>(null);
  const wide = useWide();
  const open = useCallback((id: ID) => setItemId(id), []);
  const close = () => setItemId(null);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      <Modal visible={!!itemId} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={close}>
        <Pressable style={[styles.backdrop, wide && styles.backdropWide]} onPress={close} accessibilityLabel={tr('Cerrar', 'Close')}>
          <Pressable style={[styles.sheet, wide && styles.sheetWide]} onPress={(e) => e.stopPropagation?.()}>
            {itemId ? <ItemQuick itemId={itemId} onClose={close} /> : null}
          </Pressable>
        </Pressable>
      </Modal>
    </Ctx.Provider>
  );
}

/** Lo que se necesita de un objeto sin abrir su página. `onClose` solo cuando está en una ventana. */
export function ItemQuick({ itemId, onClose, onGone }: { itemId: ID; onClose?: () => void; onGone?: () => void }) {
  const data = useData();
  const qc = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const q = useQuery({ queryKey: ['itemActions', itemId], queryFn: async () => {
    const item = await data.getItemWithLocation(itemId);
    return item ? { item, tags: await data.getItemTags(itemId), path: (await data.getItemPath(itemId)).filter((s) => s.kind === 'room' || s.kind === 'container').map((s) => s.name).join(' › ') } : null;
  } });
  if (!q.data) return <Block><Dim>{q.isLoading ? tr('Cargando…', 'Loading…') : tr('Ya no está', 'It is gone')}</Dim></Block>;
  const { item, tags, path } = q.data;
  const refresh = () => qc.invalidateQueries();
  const open = () => { onClose?.(); router.push(`/item/${itemId}`); };

  async function setQuantity(next: number) { await data.updateItem(itemId, { quantity: next }); refresh(); }
  async function move(loc: LocationValue) {
    if (!loc.roomId) return;
    const back = { room_id: item.room_id, container_id: item.container_id ?? null };
    await data.updateItem(itemId, { room_id: loc.roomId, container_id: loc.containerId });
    refresh();
    onClose?.();
    toast(tr(`Movido a ${loc.label}`, `Moved to ${loc.label}`), { actionLabel: tr('Deshacer', 'Undo'), onAction: async () => { await data.updateItem(itemId, back); refresh(); } });
  }
  async function remove() {
    await data.deleteItem(itemId);
    refresh();
    onClose?.();
    onGone?.();
    toast(tr(`${item.name}: eliminado`, `${item.name}: deleted`), { actionLabel: tr('Deshacer', 'Undo'), onAction: async () => { await data.restoreItem(itemId); refresh(); } });
  }
  return (
    <>
      {item.photo_uri ? <Image source={{ uri: item.photo_uri }} style={styles.photo} contentFit="cover" /> : null}
      <Block>
        <View style={styles.head}>
          <Text style={styles.name}>{item.name}</Text>
          <IconButton icon={item.favorite === 1 ? 'star' : 'star-outline'} label={item.favorite === 1 ? tr('Quitar de favoritos', 'Remove from favourites') : tr('Marcar como favorito', 'Mark as favourite')}
            onPress={async () => { await data.setItemFavorite(itemId, item.favorite !== 1); refresh(); }} />
          {onClose ? <IconButton icon="close" label={tr('Cerrar', 'Close')} onPress={onClose} /> : null}
        </View>
        {item.description ? <Dim>{item.description}</Dim> : null}
        <View style={styles.buttons}>
          <Button label={tr('Abrir ficha', 'Open')} onPress={open} />
          <Button label={tr('Prestar', 'Lend')} variant="ghost" onPress={() => { onClose?.(); router.push({ pathname: '/loans', params: { item: itemId } }); }} />
          <MoreMenu label={tr('Más', 'More')} items={[
            { label: tr('Recepciones', 'Deliveries'), onPress: () => { onClose?.(); router.push({ pathname: '/deliveries', params: { item: itemId } }); } },
            { label: tr('Existencias por ubicación', 'Stock by location'), onPress: () => { onClose?.(); router.push({ pathname: '/stock-locations', params: { item: itemId } }); } },
            null, { label: tr('Eliminar', 'Delete'), danger: true, onPress: () => { void remove(); } },
          ]} />
        </View>
      </Block>
      <Block>
        <Field label={tr('Está en', 'Kept in')}><LocationPicker value={{ roomId: item.room_id, containerId: item.container_id, label: path }} onChange={move} /></Field>
        <Datum label={tr('Cantidad', 'Quantity')}><Stepper label={tr('Cantidad', 'Quantity')} value={item.quantity} onChange={setQuantity} /></Datum>
        <Datum label={tr('Etiquetas', 'Tags')}>{tags.map((t) => t.name).join(', ')}</Datum>
      </Block>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,10,10,0.42)', justifyContent: 'flex-end' },
  backdropWide: { justifyContent: 'center', alignItems: 'center' },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 11, borderTopRightRadius: 11, paddingBottom: space(5), overflow: 'hidden' },
  sheetWide: { width: 420, borderRadius: 11, paddingBottom: 0, ...web({ boxShadow: 'var(--hoard-s3), 0 0 0 1px var(--hoard-borde)' }) },
  photo: { width: '100%', height: 190, backgroundColor: colors.sunken },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space(1) },
  name: { flex: 1, color: colors.text, fontSize: type.f3, fontWeight: '600', paddingVertical: 4 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2), marginTop: space(2) },
  radius: { borderRadius: radius.md },
});
