import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../../src/db/provider';
import { getServerSync } from '../../src/db/serverSync';
import type { Container } from '../../src/db/types';
import { ContainerSheet } from '../../src/features/CreateSheets';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { FamilyDetailState } from '../../src/features/FamilyDetailState';
import { ItemQuick } from '../../src/features/ItemActionsSheet';
import { PlaceList } from '../../src/features/PlaceList';
import { PhotoLooks, PhotoLookSheet } from '../../src/features/PhotoLook';
import { useLooks } from '../../src/features/lookApi';
import { placeUri, Proposals, useChanges } from '../../src/features/Proposals';
import { PublishDeliveryLocation } from '../../src/features/PublishDeliveryLocation';
import { printLabel } from '../../src/features/qrLabels';
import { things, tr } from '../../src/i18n';
import { colors, size, space, type } from '../../src/theme';
import { Button, EmptyState } from '../../src/ui/components';
import { containerKindLabel } from '../../src/ui/kinds';
import { Block, Datum, Page } from '../../src/ui/Page';
import { useToast } from '../../src/ui/ToastProvider';

export default function ContainerScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const data = useData();
  const router = useRouter();
  const changes = useChanges();
  const [looking, setLooking] = useState(false);
  const looks = useLooks('container', id);
  const toast = useToast();
  const qc = useQueryClient();
  const [subSheet, setSubSheet] = useState(false);
  const [editSheet, setEditSheet] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const q = useQuery({
    queryKey: ['container', id],
    queryFn: async () => {
      const container = await data.getContainer(id);
      if (!container) return { container: null as Container | null };
      const ancestors: Container[] = [];
      let pid = container.parent_container_id;
      const guard = new Set<string>();
      while (pid && !guard.has(pid)) {
        guard.add(pid);
        const p = await data.getContainer(pid);
        if (!p) break;
        ancestors.unshift(p);
        pid = p.parent_container_id;
      }
      const room = await data.getRoom(container.room_id);
      const children = await data.listChildContainers(id);
      const counts = await Promise.all(children.map((c) => data.listItemsInContainerDeep(c.id).then((a) => a.length)));
      const items = await data.listItemsInContainer(id);
      const deepCount = (await data.listItemsInContainerDeep(id)).length;
      return { container, ancestors, room, children: children.map((c, i) => ({ c, count: counts[i] })), items, deepCount };
    },
  });

  const refresh = () => qc.invalidateQueries();

  async function createSub(draft: { name: string; kind: string | null }) {
    await data.addContainer(q.data!.container!.room_id, draft.name, {
      kind: draft.kind ?? 'drawer',
      parentContainerId: id,
    });
    refresh();
  }

  async function saveMeta(draft: { name: string; kind: string | null }) {
    await data.updateContainerMeta(id, { name: draft.name, kind: draft.kind });
    refresh();
  }

  async function removeContainer() {
    const c = q.data?.container;
    if (!c) return;
    await data.deleteContainer(id);
    refresh();
    router.back();
    toast(tr(`${c.name}: eliminado. Sus objetos quedan sueltos en la habitación`, `${c.name}: deleted. Its items stay loose in the room`));
  }

  if (q.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const container = q.data?.container;
  if (q.isError || !container) {
    return <FamilyDetailState back={() => router.replace('/(tabs)')}
      missingLabel={from === 'hoard' ? undefined : 'Mueble no encontrado'} retry={q.isError ? () => { void q.refetch(); } : undefined} />;
  }

  const { ancestors = [], room, children = [], items = [], deepCount = 0 } = q.data!;

  async function printContainerLabel() {
    try {
      await printLabel('container', id, container!.name, [room?.name, ...ancestors.map((a) => a.name)].filter(Boolean).join(' › '));
    } catch (error) {
      toast(error instanceof Error ? error.message : tr('No se pudo imprimir la etiqueta.', 'The label could not be printed.'));
    }
  }

  const online = getServerSync()?.status.mode === 'online';
  const picked = items.some((it) => it.id === chosen) ? chosen : null;
  const empty = !children.length && !items.length;
  return (
    <Page title={container.name} back count={things(deepCount)}
      above={<Proposals uri={placeUri('container', id)} />}
      tools={[
        { label: tr('Objeto', 'Item'), icon: 'add', primary: true, onPress: () => router.push({ pathname: '/add', params: { roomId: container.room_id, containerId: id } }) },
        { label: tr('Cajón o caja', 'Drawer or box'), icon: 'add', onPress: () => setSubSheet(true) },
        online && { label: tr('Inventariar con fotos', 'Inventory from photos'), icon: 'camera-outline', onPress: () => setLooking(true) },
        { label: tr('Editar mueble', 'Edit furniture'), menu: true, onPress: () => setEditSheet(true) },
        { label: tr('Imprimir etiqueta QR', 'Print QR label'), menu: true, onPress: () => { void printContainerLabel(); } },
        online && { label: tr('Etiquetas', 'Labels'), menu: true, onPress: () => window.location.assign(`${getServerSync()?.status.base || ''}/etiquetas?de=container:${encodeURIComponent(id)}`) },
        { label: tr('Mover objetos de aquí', 'Move items from here'), menu: true, onPress: () => router.push({ pathname: '/(tabs)/search', params: { scope: id, kind: 'container' } }) },
        { label: tr('Recontar existencias', 'Count stock'), menu: true, onPress: () => router.push({ pathname: '/stocktake', params: { location: id } }) },
        { label: tr('Recepciones aquí', 'Deliveries here'), menu: true, onPress: () => router.push({ pathname: '/deliveries', params: { location: id } }) },
        null, { label: tr('Eliminar mueble', 'Delete furniture'), menu: true, danger: true, onPress: () => setConfirmDelete(true) },
      ]}
      inspector={<>
        {picked ? <ItemQuick key={picked} itemId={picked} onGone={() => setChosen(null)} /> : null}
        <Block title={tr('Dónde está', 'Where it is')}>
          <View style={styles.crumbs}>
            {room ? <Crumb name={room.name} onPress={() => router.push(`/room/${room.id}`)} /> : null}
            {ancestors.map((a) => <Crumb key={a.id} name={a.name} next onPress={() => router.push(`/container/${a.id}`)} />)}
          </View>
          <Datum label={tr('Tipo', 'Kind')}>{containerKindLabel(container.kind)}</Datum>
        </Block>
        {online ? <Block title={tr('Entregas', 'Deliveries')}><PublishDeliveryLocation key={id} location={id} /></Block> : null}
      </>}>
      <FamilyArrival active={from === 'hoard'} title={container.name}>
        {confirmDelete ? (
          <View style={styles.confirm} accessibilityRole="alert">
            <Text style={styles.confirmText}>{deepCount > 0
              ? tr(`Se elimina el mueble con sus cajones. ${deepCount === 1 ? 'Su objeto queda suelto' : `Sus ${deepCount} objetos quedan sueltos`} en la habitación.`, `The furniture and its drawers are deleted. ${deepCount === 1 ? 'Its item stays loose' : `Its ${deepCount} items stay loose`} in the room.`)
              : tr('¿Eliminar este mueble?', 'Delete this furniture?')}</Text>
            <Button label={tr('Eliminar', 'Delete')} variant="danger" onPress={removeContainer} />
            <Button label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => setConfirmDelete(false)} />
          </View>
        ) : null}
        {empty && !changes.length ? <EmptyState title={tr('Está vacío', 'It is empty')} subtitle={tr('Guarda aquí un objeto o añade sus cajones.', 'Add an item here or its drawers.')} /> : null}
        <PhotoLooks looks={looks} kind="container" id={id} />
        <PlaceList photos={new Set(looks.flatMap((x) => x.added.filter((y) => y.cut).map((y) => y.item!)))} here={[room?.name, ...ancestors.map((a) => a.name), container.name].filter(Boolean).join(' › ')} boxes={children} items={items} boxesTitle={tr('Dentro', 'Inside')} itemsTitle={tr('Objetos', 'Items')} chosen={picked} onChoose={setChosen}
          onOpenBox={(box) => router.push(`/container/${box}`)} onOpenItem={(item) => router.push(`/item/${item}`)} />
      </FamilyArrival>
      <ContainerSheet visible={subSheet} onClose={() => setSubSheet(false)} onSubmit={createSub} title={tr('Cajón o caja', 'Drawer or box')} />
      <ContainerSheet visible={editSheet} onClose={() => setEditSheet(false)} onSubmit={saveMeta} title={tr('Editar mueble', 'Edit furniture')} submitLabel={tr('Guardar', 'Save')} initial={{ name: container.name, kind: container.kind }} />
      <PhotoLookSheet kind="container" id={id} name={container.name} visible={looking} onClose={() => setLooking(false)} />
    </Page>
  );
}

function Crumb({ name, onPress, next }: { name: string; onPress: () => void; next?: boolean }) {
  return <>{next ? <Text style={styles.sep}>›</Text> : null}<Pressable accessibilityRole="link" onPress={onPress} style={styles.crumb}><Text style={styles.crumbText}>{name}</Text></Pressable></>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  crumbs: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space(1.5) },
  crumb: { minHeight: size.control, justifyContent: 'center' }, crumbText: { color: colors.text, fontSize: type.f2, textDecorationLine: 'underline', textDecorationColor: colors.textOff }, sep: { color: colors.textDim, fontSize: type.f2 },
  confirm: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2), padding: space(3), borderBottomWidth: 1, borderBottomColor: colors.line }, confirmText: { color: colors.text, fontSize: type.f2, flexGrow: 1, flexShrink: 1, flexBasis: 240 },
});
