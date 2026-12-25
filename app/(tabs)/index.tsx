import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { listPackingProgress } from '../../src/features/packingKits';
import { getServerSync } from '../../src/db/serverSync';
import { uiCall } from '../../src/features/serverApi';
import { listSavedSearches } from '../../src/features/savedSearches';
import { useData } from '../../src/db/provider';
import { hasExampleItems, onlyExampleItems } from '../../src/db/demo';
import { seedInitialHome } from '../../src/db/seed';
import { colors, fonts, radius, space } from '../../src/theme';
import { useSyncStatus } from '../../src/db/useSync';
import { ItemRow } from '../../src/ui/ItemRow';
import { thing } from '../../src/features/houseMarks';
import { usePrompt } from '../../src/ui/PromptProvider';
import { useToast } from '../../src/ui/ToastProvider';
import { Proposals } from '../../src/features/Proposals';

export default function InicioScreen() {
  const data = useData();
  const router = useRouter();
  const prompt = usePrompt();
  const toast = useToast();
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const sync = useSyncStatus();
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
  const loansLabel = english ? 'Loans' : 'Préstamos';
  const restockLabel = english ? 'Restock' : 'Reposición';
  const resumeLabel = english ? 'Resume saved packing list' : 'Reanudar recogida guardada';
  const collectionsLabel = english ? 'Saved packing lists' : 'Recogidas guardadas';
  const inboxLabel = english ? 'To put away' : 'Por colocar';
  // Páginas que sirve el ordenador: solo se ofrecen en la web conectada con él.
  const computerPages = Platform.OS === 'web' && sync.mode === 'online' ? [
    { path: '/colecciones', icon: 'albums-outline' as const, label: english ? 'Collections' : 'Colecciones' },
    { path: '/etiquetas', icon: 'qr-code-outline' as const, label: english ? 'Labels' : 'Etiquetas' },
  ] : [];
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
  const recentLabel = english ? 'Latest delivery' : 'Última recepción';
  const waitingLabel = english ? 'Purchase transfers waiting' : 'Envíos de compra pendientes';
  const savedSearches = useQuery({ queryKey: ['savedSearches', sync.version], enabled: sync.mode === 'online',
    queryFn: listSavedSearches, placeholderData: previous => previous });
  const savedCollection = useQuery({ queryKey: ['packingProgress', sync.version], placeholderData: previous => previous, enabled: sync.mode === 'online', queryFn: listPackingProgress });
  const collections = savedCollection.data?.collections ?? [];
  const where = sync.base === null ? 'En este dispositivo' : sync.mode === 'online' ? 'Sincronizado con el ordenador' : sync.mode === 'demo' ? 'Casa de ejemplo: solo en este navegador' : sync.mode === 'connecting' ? 'Conectando con el ordenador…' : 'Sin conexión con el ordenador';
  const [confirmDemoReset, setConfirmDemoReset] = useState(false);
  const homesQ = useQuery({ queryKey: ['homes'], queryFn: () => data.listHomes() });
  const roomsQ = useQuery({ queryKey: ['allRooms'], queryFn: () => data.listAllRooms() });
  const recentQ = useQuery({ queryKey: ['recent'], queryFn: () => data.listRecentItems(5) });
  const statsQ = useQuery({ queryKey: ['stats'], queryFn: () => data.getStats() });
  const demoQ = useQuery({ queryKey: ['demoDetection'], queryFn: () => data.searchItems('') });
  const home = homesQ.data?.[0];
  const rooms = roomsQ.data ?? [];
  const recent = recentQ.data ?? [];
  const isDemo = home?.name === 'Mi casa' && hasExampleItems(demoQ.data ?? []);
  const pureDemo = isDemo && onlyExampleItems(demoQ.data ?? []);

  async function clearDemo() {
    await data.clearAll();
    setConfirmDemoReset(false);
    await qc.invalidateQueries();
    toast('Casa de ejemplo eliminada');
  }

  async function createFirstHome() {
    const name = await prompt({ title: 'Tu vivienda', placeholder: 'Por ejemplo, Mi casa', confirmLabel: 'Continuar' });
    if (!name?.trim()) return;
    const roomName = await prompt({ title: 'Primera habitación', placeholder: 'Por ejemplo, Salón', confirmLabel: 'Crear' });
    if (!roomName?.trim()) return;
    const created = await data.addHome(name.trim(), 'home');
    const floor = await data.addFloor(created.id, 'Planta principal', 900, 700);
    await data.addRoom(floor.id, roomName.trim(), { x_cm: 10, y_cm: 10, width_cm: 300, height_cm: 300 });
    await qc.invalidateQueries();
    toast('Ya puedes guardar tu primer objeto');
    router.push('/add');
  }

  async function loadExample() {
    if (!(await data.isEmpty())) return;
    await seedInitialHome(data);
    await qc.invalidateQueries();
    toast('Casa de ejemplo cargada');
  }

  if (homesQ.isLoading) return <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.brandRow}>
        <View style={styles.brandMark}><Ionicons name="home" size={20} color={colors.onAccent} /></View>
        <Text style={styles.brand}>HomeHoard</Text>
        <Text style={[styles.local, sync.mode === 'offline' && { color: colors.warn }]}>{where}</Text>
      </View>
      {!home ? (
        <View style={styles.onboarding}>
          <Text style={styles.heroTitle}>Tu casa</Text>
          <Text style={styles.heroText}>Anota en qué habitación, mueble y cajón está cada objeto, y búscalo después por nombre, etiqueta o sitio.</Text>
          <Pressable accessibilityRole="button" style={styles.primaryAction} onPress={createFirstHome}><Ionicons name="add" size={21} color={colors.onAccent} /><Text style={styles.primaryText}>Crear mi casa</Text></Pressable>
          <Pressable accessibilityRole="button" style={styles.exampleAction} onPress={loadExample}><Text style={styles.exampleText}>Explorar con una casa de ejemplo</Text><Ionicons name="arrow-forward" size={16} color={colors.accent} /></Pressable>
          <Text style={styles.hint}>La casa de ejemplo contiene datos ficticios y no se guarda en el ordenador. {sync.base === null ? 'Tus datos se guardan en este dispositivo.' : 'Tu casa se guarda en el ordenador.'}</Text>
        </View>
      ) : (
        <>
          {isDemo ? <View style={styles.demoBanner}><Text style={styles.demoText}>{pureDemo ? 'Esta es una casa de ejemplo con objetos ficticios.' : 'Esta casa todavía contiene los objetos de ejemplo. También hay objetos añadidos: guarda una copia antes de empezar de cero.'}</Text>{pureDemo ? (confirmDemoReset ? <><Pressable onPress={clearDemo}><Text style={styles.demoLink}>Sí, empezar de cero</Text></Pressable><Pressable onPress={() => setConfirmDemoReset(false)}><Text style={styles.demoLink}>Cancelar</Text></Pressable></> : <Pressable onPress={() => setConfirmDemoReset(true)}><Text style={styles.demoLink}>Empezar con mi casa</Text></Pressable>) : null}</View> : null}
          <View style={styles.hero}>
            <View><Text style={styles.heroTitle}>{home.name}</Text><Text style={styles.heroText}>Busca un objeto por nombre, etiqueta o sitio y ve a su ubicación.</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="Buscar objetos" style={styles.searchAction} onPress={() => router.push('/(tabs)/search')}><Ionicons name="search" size={23} color={colors.accent} /><Text style={styles.searchActionText}>Buscar objeto, habitación o mueble…</Text><Ionicons name="arrow-forward" size={18} color={colors.accent} /></Pressable>
          </View>
          <View style={[styles.main, width >= 850 && styles.mainWide]}>
            <View style={[styles.primaryColumn, width >= 850 && { flex: 1.15 }]}>
              {savedSearches.data?.searches.length ? (
                <View style={{ gap: space(2) }}>
                  <Text style={styles.sectionTitle}>{english ? 'Saved searches' : 'Búsquedas guardadas'}</Text>
                  {savedSearches.data.searches.slice(0, 3).map(search => (
                    <Pressable key={search.id} accessibilityRole="button" accessibilityLabel={search.name} style={styles.addAction}
                      onPress={() => router.push({ pathname: '/(tabs)/search', params: { saved: search.id } })}>
                      <Ionicons name="bookmark-outline" size={22} color={colors.accent} />
                      <Text style={styles.addText}>{search.name}</Text>
                      <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {intake?.room && intake.count > 0 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={inboxLabel} style={styles.addAction}
                  onPress={() => router.push({ pathname: '/(tabs)/search', params: { scope: intake.room!.id, kind: 'room' } })}>
                  <Ionicons name="file-tray-outline" size={23} color={colors.accent} />
                  <Text style={styles.addText}>{inboxLabel + ' (' + intake.count + ')'}</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
                </Pressable>
              ) : null}
              {recentDelivery ? <Pressable accessibilityRole="button" accessibilityLabel={`${recentLabel} · ${recentDelivery.label}`}
                style={styles.addAction} onPress={() => router.push({ pathname: '/deliveries', params: { receipt: recentDelivery.id } })}>
                <Ionicons name="cube-outline" size={23} color={colors.accent} />
                <Text style={styles.addText}>{recentLabel} · {recentDelivery.label}</Text>
                <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
              </Pressable> : null}
              {pendingOrder ? <Pressable accessibilityRole="button" accessibilityLabel={`${waitingLabel} (${overview.data?.pending_count})`}
                style={styles.addAction} onPress={() => router.push(overview.data?.pending_count === 1
                  ? { pathname: '/restock', params: { order: pendingOrder.id } } : '/restock')}>
                <Ionicons name="time-outline" size={23} color={colors.accent} />
                <Text style={styles.addText}>{waitingLabel} ({overview.data?.pending_count})</Text>
                <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
              </Pressable> : null}
              <View style={styles.sectionTop}><Text style={styles.sectionTitle}>Tus espacios</Text><Pressable onPress={() => router.push('/(tabs)/plan')}><Text style={styles.link}>Ver plano →</Text></Pressable></View>
              {rooms.length ? <View style={styles.rooms}>{rooms.slice(0, 8).map(({ room, label }) => <Pressable key={room.id} {...thing('room', room.id, room.name, true)} accessibilityRole="button" style={styles.roomRow} onPress={() => router.push(`/room/${room.id}`)}><View style={styles.roomIcon}><Ionicons name="grid-outline" size={20} color={colors.accent} /></View><View style={{ flex: 1 }}><Text style={styles.roomName}>{room.name}</Text>{label !== room.name ? <Text style={styles.roomLocation}>{label}</Text> : null}</View><Ionicons name="chevron-forward" size={17} color={colors.textDim} /></Pressable>)}</View> : <Text style={styles.hint}>Aún no hay habitaciones. Añade una desde el plano.</Text>}
              <Pressable accessibilityRole="button" style={styles.addAction} onPress={() => router.push('/add')}><Ionicons name="add-circle" size={23} color={colors.accent} /><Text style={styles.addText}>Guardar un objeto</Text><Ionicons name="arrow-forward" size={17} color={colors.accent} /></Pressable>
              <Pressable accessibilityRole="button" style={styles.addAction} onPress={() => router.push('/kits')}><Ionicons name="bag-handle-outline" size={23} color={colors.accent} /><Text style={styles.addText}>Preparar un kit</Text><Ionicons name="arrow-forward" size={17} color={colors.accent} /></Pressable>
              {collections.length ? (
                <Pressable accessibilityRole="button" accessibilityLabel={collections.length === 1 ? resumeLabel : collectionsLabel}
                  style={styles.addAction} onPress={() => router.push(collections.length === 1
                    ? { pathname: '/kits', params: { collection: collections[0].id } } : '/kits')}>
                  <Ionicons name="checkbox-outline" size={23} color={colors.accent} />
                  <Text style={styles.addText}>{collections.length === 1 ? resumeLabel : collectionsLabel + ' (' + collections.length + ')'}</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={loansLabel} style={styles.addAction} onPress={() => router.push('/loans')}><Ionicons name="swap-horizontal-outline" size={23} color={colors.accent} /><Text style={styles.addText}>{loansLabel}</Text><Ionicons name="arrow-forward" size={17} color={colors.textDim} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={english ? 'Deliveries' : 'Recepciones'} style={styles.addAction} onPress={() => router.push('/deliveries')}><Ionicons name="cube-outline" size={23} color={colors.accent} /><Text style={styles.addText}>{english ? 'Deliveries' : 'Recepciones'}</Text><Ionicons name="arrow-forward" size={17} color={colors.textDim} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={restockLabel} style={styles.addAction} onPress={() => router.push('/restock')}><Ionicons name="basket-outline" size={23} color={colors.accent} /><Text style={styles.addText}>{restockCount ? `${restockLabel} (${restockCount})` : restockLabel}</Text><Ionicons name="arrow-forward" size={17} color={colors.textDim} /></Pressable>
              <Pressable accessibilityRole="button" style={styles.addAction} onPress={() => router.push('/warranties')}><Ionicons name="calendar-outline" size={23} color={colors.accent} /><Text style={styles.addText}>Consultar garantías</Text><Ionicons name="arrow-forward" size={17} color={colors.accent} /></Pressable>
              {computerPages.map((page) => (
                <Pressable key={page.path} accessibilityRole="link" accessibilityLabel={page.label} style={styles.addAction}
                  onPress={() => window.location.assign(getServerSync()!.url(page.path))}>
                  <Ionicons name={page.icon} size={23} color={colors.accent} />
                  <Text style={styles.addText}>{page.label}</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors.textDim} />
                </Pressable>
              ))}
            </View>
            <View style={[styles.secondaryColumn, width >= 850 && { flex: 1 }]}>
              <View style={styles.sectionTop}><Text style={styles.sectionTitle}>Últimos objetos</Text><Text style={styles.count}>{statsQ.data?.items ?? 0} en total</Text></View>
              {recent.length ? recent.map((item) => <ItemRow key={item.id} id={item.id} title={item.name} subtitle={item.containerName ? `${item.roomName} › ${item.containerName}` : item.roomName} photoUri={item.photo_uri} quantity={item.quantity} onPress={() => router.push(`/item/${item.id}`)} />) : <View style={styles.emptyRecent}><Ionicons name="cube-outline" size={28} color={colors.accent} /><Text style={styles.emptyTitle}>Aún no hay objetos</Text><Text style={styles.hint}>Añade un objeto y anota dónde está. Aparecerá en esta lista.</Text></View>}
            </View>
          </View>
          <Proposals uri={`hoard://homehoard/home/${encodeURIComponent(home.id)}`} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { width: '100%', maxWidth: 1040, alignSelf: 'center', paddingHorizontal: space(5), paddingTop: space(7), paddingBottom: space(12), gap: space(9) },
  loading: { flex: 1, backgroundColor: colors.bg, justifyContent: 'center' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  brandMark: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  brand: { color: colors.accent, fontFamily: fonts.serif, fontWeight: '700', fontSize: 20 },
  local: { marginLeft: 'auto', color: colors.textDim, fontSize: 12 },
  onboarding: { maxWidth: 650, paddingTop: space(13), gap: space(5) },
  hero: { gap: space(7), paddingVertical: space(5) },
  homeLabel: { color: colors.accent, fontSize: 14, fontWeight: '700', marginBottom: space(2) },
  heroTitle: { color: colors.text, fontFamily: fonts.serif, fontSize: 40, fontWeight: '700', lineHeight: 48 },
  heroText: { color: colors.textDim, fontSize: 17, lineHeight: 25, marginTop: space(3), maxWidth: 550 },
  searchAction: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(5), backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, maxWidth: 680 },
  searchActionText: { color: colors.textDim, fontSize: 16, flex: 1 },
  primaryAction: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: space(2), paddingHorizontal: space(6), paddingVertical: space(4), backgroundColor: colors.accent, borderRadius: radius.md },
  primaryText: { color: colors.onAccent, fontSize: 16, fontWeight: '700' },
  exampleAction: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(2) },
  exampleText: { color: colors.accent, fontWeight: '700' },
  main: { gap: space(8) }, mainWide: { flexDirection: 'row' },
  primaryColumn: { gap: space(3) }, secondaryColumn: { gap: space(3) },
  sectionTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  sectionTitle: { color: colors.text, fontFamily: fonts.serif, fontSize: 22, fontWeight: '700' },
  link: { color: colors.accent, fontWeight: '700' }, count: { color: colors.textDim, fontSize: 13 },
  rooms: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  roomRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(4), paddingVertical: space(3), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  roomIcon: { width: 37, height: 37, borderRadius: 10, backgroundColor: colors.surface2, justifyContent: 'center', alignItems: 'center' },
  roomName: { color: colors.text, fontWeight: '700', fontSize: 15 }, roomLocation: { color: colors.textDim, fontSize: 12, marginTop: 2 },
  addAction: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(3) }, addText: { color: colors.accent, fontWeight: '700', fontSize: 15, flex: 1 },
  emptyRecent: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(6), gap: space(2) }, emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  hint: { color: colors.textDim, fontSize: 14, lineHeight: 21, maxWidth: 500 },
  demoBanner: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), alignItems: 'center', backgroundColor: colors.banner, borderRadius: radius.md, padding: space(3) },
  demoText: { color: colors.text, flexGrow: 1, fontSize: 13 },
  demoLink: { color: colors.accent, fontWeight: '700', fontSize: 13 },
});
