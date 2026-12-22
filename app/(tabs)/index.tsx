import { Ionicons } from '../../src/ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { hasExampleItems, onlyExampleItems } from '../../src/db/demo';
import { useData } from '../../src/db/provider';
import { seedInitialHome } from '../../src/db/seed';
import { useSyncStatus } from '../../src/db/useSync';
import { todayIso } from '../../src/features/dates';
import { dropOn, thing } from '../../src/features/houseGestures';
import { ItemQuick, useItemActions } from '../../src/features/ItemActionsSheet';
import { FloorPlanView } from '../../src/plan/FloorPlanView';
import { groupOf } from '../../src/features/maintenanceCore';
import { listPackingProgress } from '../../src/features/packingKits';
import { placeUri, proposed, Proposals, useChanges } from '../../src/features/Proposals';
import { listSavedSearches } from '../../src/features/savedSearches';
import { uiCall } from '../../src/features/serverApi';
import { things, tr } from '../../src/i18n';
import { colors, radius, size, space, type, useWide } from '../../src/theme';
import { Button, EmptyState, NavRow } from '../../src/ui/components';
import { ItemRow } from '../../src/ui/ItemRow';
import { roomLineIcon } from '../../src/ui/kinds';
import { Block, Dim, ListTitle, Page } from '../../src/ui/Page';
import { usePrompt } from '../../src/ui/PromptProvider';
import { useToast } from '../../src/ui/ToastProvider';

export default function InicioScreen() {
  const data = useData();
  const router = useRouter();
  const prompt = usePrompt();
  const toast = useToast();
  const qc = useQueryClient();
  const sync = useSyncStatus();
  const inbox = useQuery({
    queryKey: ['purchaseInbox', sync.version],
    enabled: sync.mode === 'online',
    queryFn: () => uiCall<{ room: { id: string } | null; count: number }>('home_purchase_inbox', {}),
  });
  const intake = inbox.data;
  const overview = useQuery({ queryKey: ['stock-overview', sync.version], enabled: sync.mode === 'online',
    placeholderData: previous => previous,
    queryFn: () => uiCall<{ restock_count: number; pending_count: number; pending_order: { id: string; label: string } | null;
      latest_delivery: { id: string; label: string } | null }>('home_stock_overview', {}) });
  const restockCount = overview.data?.restock_count ?? 0;
  const recentDelivery = overview.data?.latest_delivery;
  const pendingOrder = overview.data?.pending_order;
  const savedSearches = useQuery({ queryKey: ['savedSearches', sync.version], enabled: sync.mode === 'online',
    queryFn: listSavedSearches, placeholderData: previous => previous });
  const savedCollection = useQuery({ queryKey: ['packingProgress', sync.version], placeholderData: previous => previous, enabled: sync.mode === 'online', queryFn: listPackingProgress });
  const collections = savedCollection.data?.collections ?? [];
  const [confirmDemoReset, setConfirmDemoReset] = useState(false);
  const homesQ = useQuery({ queryKey: ['homes'], queryFn: () => data.listHomes() });
  const roomsQ = useQuery({ queryKey: ['allRooms'], queryFn: () => data.listAllRooms() });
  const recentQ = useQuery({ queryKey: ['recent', 12], queryFn: () => data.listRecentItems(12) });
  const statsQ = useQuery({ queryKey: ['stats'], queryFn: () => data.getStats() });
  const demoQ = useQuery({ queryKey: ['demoDetection'], queryFn: () => data.searchItems('') });
  const actions = useItemActions();
  const changes = useChanges();
  const home = homesQ.data?.[0];
  const rooms = roomsQ.data ?? [];
  const recent = recentQ.data ?? [];
  const isDemo = home?.name === 'Mi casa' && hasExampleItems(demoQ.data ?? []);
  const pureDemo = isDemo && onlyExampleItems(demoQ.data ?? []);

  async function clearDemo() {
    await data.clearAll();
    setConfirmDemoReset(false);
    await qc.invalidateQueries();
    toast(tr('Casa de ejemplo eliminada', 'Example home removed'));
  }

  async function createFirstHome() {
    const name = await prompt({ title: tr('Tu vivienda', 'Your home'), placeholder: tr('Por ejemplo, Mi casa', 'For example, My home'), confirmLabel: tr('Continuar', 'Continue') });
    if (!name?.trim()) return;
    const roomName = await prompt({ title: tr('Primera habitación', 'First room'), placeholder: tr('Por ejemplo, Salón', 'For example, Living room'), confirmLabel: tr('Crear', 'Create') });
    if (!roomName?.trim()) return;
    const created = await data.addHome(name.trim(), 'home');
    const floor = await data.addFloor(created.id, tr('Planta principal', 'Main floor'), 900, 700);
    await data.addRoom(floor.id, roomName.trim(), { x_cm: 10, y_cm: 10, width_cm: 300, height_cm: 300 });
    await qc.invalidateQueries();
    toast(tr('Ya puedes guardar tu primer objeto', 'You can add your first item now'));
    router.push('/add');
  }

  async function loadExample() {
    if (!(await data.isEmpty())) return;
    await seedInitialHome(data);
    await qc.invalidateQueries();
    toast(tr('Casa de ejemplo cargada', 'Example home loaded'));
  }

  const tasksQ = useQuery({ queryKey: ['maintenance', 'all'], queryFn: () => data.listMaintenance() });
  const boxesQ = useQuery({ queryKey: ['roomBoxes', rooms.map((x) => x.room.id).join(',')], enabled: rooms.length > 0,
    queryFn: async () => Object.fromEntries(await Promise.all(rooms.map(async ({ room }) => [room.id, (await data.listRootContainers(room.id)).map((c) => c.name)]))) as Record<string, string[]> });
  const plansQ = useQuery({ queryKey: ['plan', 'every', home?.id], enabled: !!home,
    queryFn: async () => (await Promise.all((await data.listFloors(home!.id)).map((f) => data.getFloorPlan(f.id)))).filter((x) => x.rooms.length) });
  const [chosen, setChosen] = useState<string | null>(null);
  const wide = useWide();

  if (homesQ.isLoading) return <View style={styles.loading}><ActivityIndicator color={colors.textDim} /></View>;

  if (!home) {
    return (
      <Page title={tr('Casa', 'Home')}>
        <EmptyState title={tr('Todavía no hay casa', 'There is no home yet')} subtitle={tr('Crea la primera habitación y apunta en qué mueble y cajón está cada cosa.', 'Create the first room and note which piece of furniture and drawer holds each thing.')}>
          <View style={styles.buttons}>
            <Button label={tr('Crear mi casa', 'Create my home')} icon="add" onPress={createFirstHome} />
            <Button label={tr('Ver una casa de ejemplo', 'See an example home')} variant="ghost" onPress={loadExample} />
          </View>
          <Dim>{tr('La casa de ejemplo tiene datos ficticios y no se guarda en el ordenador.', 'The example home has made-up data and is not saved on the computer.')}</Dim>
        </EmptyState>
      </Page>
    );
  }

  const today = todayIso();
  const due = (tasksQ.data ?? []).filter((t) => !t.paused && ['overdue', 'month'].includes(groupOf(t.next_due, today)));
  const late = due.filter((t) => groupOf(t.next_due, today) === 'overdue').length;
  const count = (room: string) => (demoQ.data ?? []).filter((x) => x.room_id === room).length;
  const pending: [string, string, () => void][] = [];
  if (late) pending.push([tr('Mantenimiento vencido', 'Overdue maintenance'), String(late), () => router.push('/(tabs)/maintenance')]);
  if (due.length - late) pending.push([tr('Mantenimiento este mes', 'Maintenance this month'), String(due.length - late), () => router.push('/(tabs)/maintenance')]);
  if (intake?.room && intake.count > 0) pending.push([tr('Compras por colocar', 'Purchases to put away'), String(intake.count), () => router.push({ pathname: '/(tabs)/search', params: { scope: intake.room!.id, kind: 'room' } })]);
  if (restockCount) pending.push([tr('Por reponer', 'To restock'), String(restockCount), () => router.push('/restock')]);
  if (pendingOrder) pending.push([tr('Envíos de compra pendientes', 'Purchase transfers waiting'), String(overview.data?.pending_count ?? ''), () => router.push(overview.data?.pending_count === 1 ? { pathname: '/restock', params: { order: pendingOrder.id } } : '/restock')]);
  if (collections.length) pending.push([collections.length === 1 ? tr('Recogida a medias', 'Unfinished packing list') : tr('Recogidas a medias', 'Unfinished packing lists'), String(collections.length), () => router.push(collections.length === 1 ? { pathname: '/kits', params: { collection: collections[0].id } } : '/kits')]);
  if (recentDelivery) pending.push([tr('Última recepción', 'Latest delivery'), recentDelivery.label, () => router.push({ pathname: '/deliveries', params: { receipt: recentDelivery.id } })]);
  const picked = recent.some((x) => x.id === chosen) ? chosen : null;

  return (
    <Page title={home.name} count={things(statsQ.data?.items ?? 0)} above={<Proposals uri={placeUri('home', home.id)} />}
      tools={[
        { label: wide ? tr('Guardar un objeto', 'Add an item') : tr('Objeto', 'Item'), icon: 'add', primary: true, onPress: () => router.push('/add') },
        { label: tr('Escanear', 'Scan'), icon: 'qr-code-outline', onPress: () => router.push('/scan') },
        { label: tr('Preparar un kit', 'Prepare a kit'), menu: true, onPress: () => router.push('/kits') },
        { label: tr('Consultar garantías', 'Check warranties'), menu: true, onPress: () => router.push('/warranties') },
        { label: tr('Préstamos', 'Loans'), menu: true, onPress: () => router.push('/loans') },
        { label: tr('Recepciones', 'Deliveries'), menu: true, onPress: () => router.push('/deliveries') },
        { label: tr('Reposición', 'Restock'), menu: true, onPress: () => router.push('/restock') },
      ]}
      inspector={<>
        {picked ? <ItemQuick key={picked} itemId={picked} onGone={() => setChosen(null)} /> : null}
        <Block title={tr('Pendiente', 'Pending')}>
          {pending.length ? pending.map(([title, n, onPress]) => <NavRow key={title} title={title} subtitle={n} onPress={onPress} />) : <Dim>{tr('Todo al día', 'All up to date')}</Dim>}
        </Block>
        {savedSearches.data?.searches.length ? <Block title={tr('Búsquedas guardadas', 'Saved searches')}>
          {savedSearches.data.searches.slice(0, 6).map((search) => <NavRow key={search.id} title={search.name} onPress={() => router.push({ pathname: '/(tabs)/search', params: { saved: search.id } })} />)}
        </Block> : null}
      </>}>
      {isDemo ? (
        <View style={styles.demo}>
          <Text style={styles.demoText}>{pureDemo ? tr('Casa de ejemplo con objetos ficticios.', 'Example home with made-up items.') : tr('Esta casa todavía tiene los objetos de ejemplo. También hay objetos tuyos: guarda una copia antes de empezar de cero.', 'This home still has the example items. There are items of yours too: save a copy before starting over.')}</Text>
          {pureDemo ? (confirmDemoReset ? <><Button small label={tr('Empezar de cero', 'Start over')} variant="danger" onPress={clearDemo} /><Button small label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => setConfirmDemoReset(false)} /></> : <Button small label={tr('Empezar con mi casa', 'Start with my home')} variant="ghost" onPress={() => setConfirmDemoReset(true)} />) : null}
        </View>
      ) : null}
      {!wide ? (
        <Pressable accessibilityRole="button" accessibilityLabel={tr('Buscar objetos', 'Search items')} style={styles.search} onPress={() => router.push('/(tabs)/search')}>
          <Ionicons name="search-outline" size={17} color={colors.textDim} /><Text style={styles.searchText}>{tr('Buscar un objeto', 'Find an item')}</Text>
        </Pressable>
      ) : null}
      {wide && plansQ.data?.length ? (
        <View style={styles.plans}>
          {plansQ.data.map((plan) => (
            <View key={plan.floor.id} style={styles.plan}>
              {plansQ.data.length > 1 ? <Text style={styles.floor}>{plan.floor.name}</Text> : null}
              <FloorPlanView still plan={plan} roomCounts={Object.fromEntries(plan.rooms.map((x) => [x.id, count(x.id)]))} onSelectRoom={(id) => router.push(`/room/${id}`)} onSelectContainer={(id) => router.push(`/container/${id}`)} />
            </View>
          ))}
        </View>
      ) : null}
      {wide && plansQ.data?.length ? null : <ListTitle>{tr('Habitaciones', 'Rooms')}</ListTitle>}
      {wide && plansQ.data?.length ? null : rooms.length ? rooms.map(({ room, label }) => {
        const n = count(room.id);
        return <NavRow key={room.id} icon={roomLineIcon(room.kind)} title={label} mark={thing('room', room.id, room.name, { dataSet: dropOn('room', room.id) })} onPress={() => router.push(`/room/${room.id}`)}
          about={wide ? (boxesQ.data?.[room.id] ?? []).join(', ') : undefined} subtitle={n ? things(n) : tr('vacía', 'empty')} />;
      }) : <View style={styles.pad}><Dim>{tr('Aún no hay habitaciones. Añade una desde el plano.', 'No rooms yet. Add one from the plan.')}</Dim></View>}
      <ListTitle>{tr('Últimos objetos', 'Latest items')}</ListTitle>
      {recent.length ? recent.map((item) => (
        <ItemRow key={item.id} now={Object.fromEntries(changes.filter((c) => c.uri === placeUri('item', item.id)).map((c) => [c.path, c]))} mark={thing('item', item.id, item.name, proposed('*', placeUri('item', item.id)))} title={item.name} subtitle={item.containerName ? `${item.roomName} › ${item.containerName}` : item.roomName} photoUri={item.photo_uri} quantity={item.quantity} favorite={item.favorite === 1}
          chosen={wide ? picked === item.id : undefined} onPress={() => (wide ? setChosen(item.id) : router.push(`/item/${item.id}`))} onOpen={() => router.push(`/item/${item.id}`)} onLongPress={() => actions.open(item.id)} />
      )) : <View style={styles.pad}><Dim>{tr('Aún no hay objetos.', 'No items yet.')}</Dim></View>}
    </Page>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.bg, justifyContent: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2), marginVertical: space(2) },
  demo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2), paddingHorizontal: space(3), paddingVertical: space(2), backgroundColor: colors.litSoft },
  demoText: { color: colors.text, fontSize: type.f2, flexGrow: 1, flexShrink: 1, flexBasis: 240 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space(2), height: size.control, margin: space(3), marginBottom: 0, paddingHorizontal: 10, borderRadius: radius.md, backgroundColor: colors.sunken },
  searchText: { color: colors.textDim, fontSize: type.f2 },
  pad: { padding: space(3) },
  plans: { flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: 1, borderBottomColor: colors.border },
  plan: { flexGrow: 1, flexBasis: 420, height: 400 },
  floor: { color: colors.textDim, fontSize: type.f1, paddingHorizontal: space(3), paddingTop: space(2) },
});
