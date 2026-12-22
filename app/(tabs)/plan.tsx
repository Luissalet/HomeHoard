import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useData } from '../../src/db/provider';
import type { ID, Rect } from '../../src/db/types';
import { RoomSheet } from '../../src/features/CreateSheets';
import { FloorPlanView, PlanZoom } from '../../src/plan/FloorPlanView';
import { House3DView } from '../../src/plan/House3DView';
import { things, tr } from '../../src/i18n';
import { dropOn, thing } from '../../src/features/houseGestures';
import { colors, space, useWide } from '../../src/theme';
import { Button, EmptyState, NavRow } from '../../src/ui/components';
import { Segmented } from '../../src/ui/form';
import { roomLineIcon } from '../../src/ui/kinds';
import { Block, Dim, ListTitle, Page } from '../../src/ui/Page';
import { useToast } from '../../src/ui/ToastProvider';

export default function MapaScreen() {
  const data = useData();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const [floorId, setFloorId] = useState<ID | null>(null);
  const [editing, setEditing] = useState(false);
  const [roomSheet, setRoomSheet] = useState(false);
  const wide = useWide();
  const [box, setBox] = useState(0);
  const [zoom, setZoom] = useState(0);
  // /plan?vista=3d&objeto=<id> abre la casa en 3D mirando a ese objeto (lo usa «Ver en la casa 3D» de la ficha).
  const params = useLocalSearchParams<{ vista?: string; objeto?: string }>();
  const wantedItem = typeof params.objeto === 'string' && params.objeto ? params.objeto : undefined;
  const [view, setView] = useState<'2d' | '3d'>(params.vista === '3d' ? '3d' : '2d');
  const [focusItem, setFocusItem] = useState<ID | undefined>(wantedItem);
  useEffect(() => {
    if (params.vista !== '3d') return;
    setEditing(false);
    setView('3d');
    setFocusItem(wantedItem);
  }, [params.vista, wantedItem]);

  const homesQ = useQuery({ queryKey: ['homes'], queryFn: () => data.listHomes() });
  const home = homesQ.data?.[0];

  const floorsQ = useQuery({
    queryKey: ['floors', home?.id],
    queryFn: () => data.listFloors(home!.id),
    enabled: !!home,
  });

  useEffect(() => {
    if (!floorId && floorsQ.data && floorsQ.data.length) setFloorId(floorsQ.data[0].id);
  }, [floorsQ.data, floorId]);

  const planQ = useQuery({
    queryKey: ['plan', floorId],
    queryFn: () => data.getFloorPlan(floorId!),
    enabled: !!floorId,
  });

  const countsQ = useQuery({
    queryKey: ['counts', floorId],
    queryFn: () => data.countItemsByRoom(floorId!),
    enabled: !!floorId,
  });

  const roomCounts: Record<ID, number> = {};
  countsQ.data?.forEach((c) => {
    roomCounts[c.room.id] = c.count;
  });

  async function createRoom(draft: { name: string; kind: string | null; color: string }) {
    if (!floorId || !planQ.data) return;
    const rooms = planQ.data.rooms;
    const idx = rooms.length;
    const floorW = planQ.data.floor.width_cm;
    const cols = Math.max(1, Math.floor(floorW / 320));
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    await data.addRoom(
      floorId,
      draft.name,
      { x_cm: col * 320 + 10, y_cm: row * 320 + 10, width_cm: 300, height_cm: 300 },
      { kind: draft.kind ?? undefined, color: draft.color }
    );
    qc.invalidateQueries({ queryKey: ['plan', floorId] });
    qc.invalidateQueries({ queryKey: ['counts', floorId] });
    qc.invalidateQueries({ queryKey: ['allRooms'] });
    toast(tr(`${draft.name}: creada. Colócala con «Editar plano»`, `${draft.name}: created. Place it with “Edit plan”`));
  }

  async function saveRoomGeometry(roomId: ID, rect: Rect) {
    await data.updateRoomGeometry(roomId, rect);
    qc.invalidateQueries({ queryKey: ['plan', floorId] });
  }

  async function saveContainerGeometry(containerId: ID, rect: Rect) {
    await data.updateContainerGeometry(containerId, rect);
    qc.invalidateQueries({ queryKey: ['plan', floorId] });
  }

  if (homesQ.isLoading || floorsQ.isLoading || (floorId && planQ.isLoading)) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const floors = floorsQ.data ?? [];
  const plan = planQ.data;

  if (!home) return (
    <Page title={tr('Plano', 'Plan')}>
      <EmptyState title={tr('Todavía no hay casa', 'There is no home yet')} subtitle={tr('Créala y podrás dibujar sus habitaciones.', 'Create it and you can draw its rooms.')}>
        <Button label={tr('Ir a Casa', 'Go to Home')} onPress={() => router.push('/(tabs)')} />
      </EmptyState>
    </Page>
  );
  const rooms = plan?.rooms ?? [];
  const drawing = rooms.length > 0 && view === '2d';
  const flow = !wide && drawing && !editing; // en el móvil, el plano arriba y las habitaciones debajo
  const list = rooms.map((room) => <NavRow key={room.id} icon={roomLineIcon(room.kind)} title={room.name} subtitle={roomCounts[room.id] ? things(roomCounts[room.id]) : tr('vacía', 'empty')} mark={thing('room', room.id, room.name, { dataSet: dropOn('room', room.id) })} onPress={() => router.push(`/room/${room.id}`)} />);
  const drawn = <FloorPlanView flow={flow} zoom={flow ? zoom : undefined} plan={plan!} roomCounts={roomCounts} editable={editing} onSelectRoom={(id) => router.push(`/room/${id}`)} onSelectContainer={(id) => router.push(`/container/${id}`)}
    onRoomGeometry={saveRoomGeometry} onContainerGeometry={saveContainerGeometry} />;
  return (
    <Page title={tr('Plano', 'Plan')} count={floors.length > 1 ? null : plan?.floor.name} scroll={flow}
      search={<View style={styles.switches}>
        <Segmented options={[{ key: '2d' as const, label: tr('Plano', 'Plan') }, { key: '3d' as const, label: '3D' }]} value={view} onChange={(v) => { if (v === '3d') setEditing(false); setView(v); }} />
        {floors.length > 1 ? <Segmented options={floors.map((f) => ({ key: f.id, label: f.name }))} value={floorId} onChange={setFloorId} /> : null}
      </View>}
      tools={[
        drawing && { label: editing ? tr('Terminar', 'Finish') : tr('Editar plano', 'Edit plan'), icon: editing ? 'checkmark' : 'create-outline', primary: editing, onPress: () => setEditing((e) => !e) },
        { label: tr('Habitación', 'Room'), icon: 'add', onPress: () => setRoomSheet(true) },
        { label: tr('Guardar un objeto', 'Add an item'), icon: 'add', menu: true, onPress: () => router.push('/add') },
      ]}
      inspector={wide && drawing ? <>
        <Block title={tr('Habitaciones', 'Rooms')}>
          {list}
        </Block>
        {editing ? <Block><Dim>{tr('Arrastra una habitación o un mueble para moverlo y tira de su esquina para cambiar su tamaño.', 'Drag a room or a piece of furniture to move it and pull its corner to resize it.')}</Dim></Block> : null}
      </> : undefined}>
      {view === '3d' ? <House3DView focusItemId={focusItem} onShowPlan={() => setView('2d')} />
        : flow ? <>{drawn}<ListTitle extra={<PlanZoom value={zoom} onChange={setZoom} />}>{tr('Habitaciones', 'Rooms')}</ListTitle>{list}</>
        : rooms.length ? (
          <View style={styles.plan} onLayout={(e) => setBox(e.nativeEvent.layout.height)}>
            {box ? <View style={{ height: box }}>{drawn}</View> : null}
          </View>
        ) : (
          <EmptyState title={tr('Esta planta está vacía', 'This floor is empty')} subtitle={tr('Añade la primera habitación y colócala.', 'Add the first room and place it.')}><Button label={tr('Añadir habitación', 'Add room')} onPress={() => setRoomSheet(true)} /></EmptyState>
        )}
      <RoomSheet visible={roomSheet} onClose={() => setRoomSheet(false)} onSubmit={createRoom} />
    </Page>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  switches: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  plan: { flex: 1, overflow: 'hidden' },
});
