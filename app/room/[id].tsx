import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useData } from '../../src/db/provider';
import { getServerSync } from '../../src/db/serverSync';
import { ContainerSheet, RoomSheet } from '../../src/features/CreateSheets';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { FamilyDetailState } from '../../src/features/FamilyDetailState';
import { ItemQuick } from '../../src/features/ItemActionsSheet';
import { MaintenanceBlock } from '../../src/features/MaintenanceBlock';
import { PlaceList } from '../../src/features/PlaceList';
import { PhotoLooks, PhotoLookSheet } from '../../src/features/PhotoLook';
import { useLooks } from '../../src/features/lookApi';
import { placeUri, Proposals, useChanges } from '../../src/features/Proposals';
import { PublishDeliveryLocation } from '../../src/features/PublishDeliveryLocation';
import { things, tr } from '../../src/i18n';
import { colors } from '../../src/theme';
import { EmptyState } from '../../src/ui/components';
import { Block, Page } from '../../src/ui/Page';
import { useToast } from '../../src/ui/ToastProvider';

export default function RoomScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const data = useData();
  const router = useRouter();
  const changes = useChanges();
  const [looking, setLooking] = useState(false);
  const looks = useLooks('room', id);
  const toast = useToast();
  const qc = useQueryClient();
  const [furnitureSheet, setFurnitureSheet] = useState(false);
  const [editSheet, setEditSheet] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['room', id],
    queryFn: async () => {
      const room = await data.getRoom(id);
      const containers = await data.listRootContainers(id);
      const counts = await Promise.all(containers.map((c) => data.listItemsInContainerDeep(c.id).then((a) => a.length)));
      const loose = await data.listLooseItemsInRoom(id);
      const total = await data.countItemsInRoom(id);
      return { room, containers: containers.map((c, i) => ({ c, count: counts[i] })), loose, total };
    },
  });

  const refresh = () => qc.invalidateQueries();

  async function createFurniture(draft: { name: string; kind: string | null }) {
    const room = q.data?.room;
    if (!room) return;
    const idx = q.data!.containers.length;
    const cols = Math.max(1, Math.floor(room.width_cm / 120));
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    await data.addContainer(id, draft.name, {
      kind: draft.kind ?? 'box',
      rect: { x_cm: col * 120 + 10, y_cm: row * 90 + 90, width_cm: 100, height_cm: 70 },
    });
    refresh();
    toast(tr(`${draft.name}: añadido. Colócalo en el plano`, `${draft.name}: added. Place it on the plan`));
  }

  async function saveRoomMeta(draft: { name: string; kind: string | null; color: string }) {
    await data.updateRoomMeta(id, { name: draft.name, kind: draft.kind, color: draft.color });
    refresh();
  }

  async function removeRoom() {
    const room = q.data?.room;
    if (!room) return;
    const ok = await data.deleteRoom(id);
    if (!ok) {
      toast(tr('No se puede borrar: la habitación tiene muebles u objetos', 'It cannot be deleted: the room has furniture or items'));
      return;
    }
    refresh();
    router.back();
    toast(tr(`${room.name}: eliminada`, `${room.name}: deleted`));
  }

  if (q.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const room = q.data?.room;
  if (q.isError || !room) {
    return <FamilyDetailState back={() => router.replace('/(tabs)')}
      missingLabel={from === 'hoard' ? undefined : tr('Habitación no encontrada', 'Room not found')} retry={q.isError ? () => { void q.refetch(); } : undefined} />;
  }

  const containers = q.data!.containers;
  const loose = q.data!.loose;
  const total = q.data!.total;
  const empty = containers.length === 0 && loose.length === 0;

  const waiting = changes.length > 0;
  const online = getServerSync()?.status.mode === 'online';
  const picked = loose.some((it) => it.id === chosen) ? chosen : null;
  return (
    <Page title={room.name} back count={things(total)}
      above={<Proposals uri={placeUri('room', id)} />}
      tools={[
        { label: tr('Objeto', 'Item'), icon: 'add', primary: true, onPress: () => router.push({ pathname: '/add', params: { roomId: id } }) },
        { label: tr('Mueble', 'Furniture'), icon: 'add', onPress: () => setFurnitureSheet(true) },
        online && { label: tr('Inventariar con fotos', 'Inventory from photos'), icon: 'camera-outline', onPress: () => setLooking(true) },
        { label: tr('Editar habitación', 'Edit room'), menu: true, onPress: () => setEditSheet(true) },
        online && { label: tr('Etiquetas', 'Labels'), menu: true, onPress: () => window.location.assign(`${getServerSync()?.status.base || ''}/etiquetas?de=room:${encodeURIComponent(id)}`) },
        { label: tr('Mover objetos de aquí', 'Move items from here'), menu: true, onPress: () => router.push({ pathname: '/(tabs)/search', params: { scope: id, kind: 'room' } }) },
        { label: tr('Recontar existencias', 'Count stock'), menu: true, onPress: () => router.push({ pathname: '/stocktake', params: { location: id } }) },
        { label: tr('Recepciones aquí', 'Deliveries here'), menu: true, onPress: () => router.push({ pathname: '/deliveries', params: { location: id } }) },
        empty && null, empty && { label: tr('Eliminar habitación', 'Delete room'), menu: true, danger: true, onPress: () => { void removeRoom(); } },
      ]}
      inspector={<>
        {picked ? <ItemQuick key={picked} itemId={picked} onGone={() => setChosen(null)} /> : null}
        <Block><MaintenanceBlock target={{ kind: 'room', id, name: room.name, roomKind: room.kind }} /></Block>
        {online ? <Block title={tr('Entregas', 'Deliveries')}><PublishDeliveryLocation key={id} location={id} /></Block> : null}
      </>}>
      <FamilyArrival active={from === 'hoard'} title={room.name}>
        {empty && !waiting ? <EmptyState title={tr('Aquí no hay nada todavía', 'Nothing here yet')} subtitle={tr('Añade un mueble o guarda un objeto suelto.', 'Add a piece of furniture or a loose item.')} /> : null}
        <PhotoLooks looks={looks} kind="room" id={id} />
        <PlaceList photos={new Set(looks.flatMap((x) => x.added.filter((y) => y.cut).map((y) => y.item!)))} here={room.name} boxes={containers} items={loose} boxesTitle={tr('Muebles', 'Furniture')} itemsTitle={tr('Objetos sueltos', 'Loose items')} chosen={picked} onChoose={setChosen}
          onOpenBox={(box) => router.push(`/container/${box}`)} onOpenItem={(item) => router.push(`/item/${item}`)} />
      </FamilyArrival>
      <ContainerSheet visible={furnitureSheet} onClose={() => setFurnitureSheet(false)} onSubmit={createFurniture} />
      <RoomSheet visible={editSheet} onClose={() => setEditSheet(false)} onSubmit={saveRoomMeta} title={tr('Editar habitación', 'Edit room')} submitLabel={tr('Guardar', 'Save')}
        initial={{ name: room.name, kind: room.kind, color: room.color ?? undefined }} />
      <PhotoLookSheet kind="room" id={id} name={room.name} visible={looking} onClose={() => setLooking(false)} />
    </Page>
  );
}

const styles = StyleSheet.create({ center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg } });
