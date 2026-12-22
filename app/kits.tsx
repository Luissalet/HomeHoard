import { Ionicons } from '../src/ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { CopyFamilyLink } from '../src/features/CopyFamilyLink';
import { ReservationAlternatives } from '../src/features/ReservationAlternatives';
import { ReservationRooms } from '../src/features/ReservationRooms';
import { ReservationRestock } from '../src/features/ReservationRestock';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { FamilyArrival } from '../src/features/FamilyArrival';
import { FamilyRef } from '../src/features/FamilyRelated';
import { Now, NowUnder, styles as marks, useNow } from '../src/features/Now';
import { placeUri, proposed, Proposals } from '../src/features/Proposals';
import { ReservationPick } from '../src/features/ReservationPick';
import { stockRefId, stockRefLink, type StockRef } from '../src/features/stockHandoffs';
import { FamilyDetailState } from '../src/features/FamilyDetailState';
import { refreshFromServer, ServerError } from '../src/features/serverApi';
import { newId } from '../src/db/ids';
import type { PackingKit } from '../src/db/types';
import { useData } from '../src/db/provider';
import { normalizeText, rankSearch } from '../src/db/searchUtil';
import { useSyncStatus } from '../src/db/useSync';
import { checkKits, checkPacking, consumeReservation, deleteKit, getKit, listKits, listPackingProgress, packingProgress, pickReservedStock, recordReservationPick, refreshPackingReservation, reservationHistory, reservationStatus, saveKit, type KitSummary, type PackingCheck, type StockReservation } from '../src/features/packingKits';
import { reconcileKitSelection, reservationLineProgress } from '../src/features/kitSelection';
import { shortPlace, tr } from '../src/i18n';
import { colors, radius, size, space, type } from '../src/theme';
import { Button, IconButton, Input, Inset, NavRow } from '../src/ui/components';
import { Field, Segmented } from '../src/ui/form';
import { Page } from '../src/ui/Page';
import { useToast } from '../src/ui/ToastProvider';

type RequestRow = {item_id: string; quantity: string};
type ReservationFilter = 'all' | 'missing' | 'toPick';

function Action({label, accessibilityLabel, onPress, disabled, primary, danger}: {
  label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean;
}) {
  return <Button label={label} name={accessibilityLabel} onPress={onPress} disabled={disabled} variant={primary ? 'primary' : danger ? 'danger' : 'ghost'} />;
}

const kinds = (n: number) => (n === 1 ? tr('1 objeto', '1 item') : tr(`${n} objetos`, `${n} items`));
const gone = (id: string) => tr(`Objeto borrado (${id.slice(0, 8)})`, `Deleted item (${id.slice(0, 8)})`);

export default function KitsScreen() {
  const data = useData(), router = useRouter(), qc = useQueryClient(), toast = useToast();
  const sync = useSyncStatus(), {width} = useWindowDimensions();
  const connected = sync.mode === 'online';
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
  const { kit: addressId, collection, from, resume: resumeParam } =
    useLocalSearchParams<{ kit?: string; collection?: string; from?: string; resume?: string }>();
  const addressCollection = collection || (resumeParam === '1' ? 'active' : undefined);
  const saved = useQuery({ queryKey: ['packingProgress', sync.version], placeholderData: previous => previous,
    enabled: connected && !addressCollection, queryFn: listPackingProgress });
  const addressedKit = useQuery({ queryKey: ['packingKitAddress', addressId], enabled: connected && !!addressId && !addressCollection,
    queryFn: () => getKit(addressId!) });
  const appliedAddress = useRef<string | null>(null);
  const [kitQuery, setKitQuery] = useState(''), [kitOffset, setKitOffset] = useState(0);
  const pageSize = 10;
  const kits = useQuery({queryKey: ['packingKits', sync.version, kitQuery, kitOffset], enabled: connected && !addressCollection,
    queryFn: () => listKits(kitQuery, kitOffset, pageSize)});
  const inventory = useQuery({queryKey: ['kitInventory'], enabled: !addressCollection, queryFn: () => data.searchItems('')});
  const [kitId, setKitId] = useState<string | null>(null);
  const [name, setName] = useState(''), [notes, setNotes] = useState(''), [search, setSearch] = useState('');
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [combining, setCombining] = useState(false), [selectedKits, setSelectedKits] = useState<KitSummary[]>([]);
  const [check, setCheck] = useState<PackingCheck | null>(null);
  const [reservation, setReservation] = useState<StockReservation | null>(null);
  const [changingLocation, setChangingLocation] = useState(false);
  const consumptionAttempt = useRef<{ collection: string; id: string } | null>(null);
  const [reservationFilter, setReservationFilter] = useState<ReservationFilter>('all');
  const [finishedAt, setFinishedAt] = useState<number | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(20);
  const history = useQuery({ queryKey: ['reservation-history', sync.version, historyLimit], enabled: connected && showHistory && !addressCollection,
    placeholderData: previous => previous, queryFn: () => reservationHistory(historyLimit) });
  const historyTitle = english ? 'Finished reservations' : 'Reservas terminadas';
  const [collected, setCollected] = useState<Record<string, number>>({});
  const [stockChanged, setStockChanged] = useState(false);
  const [collectionName, setCollectionName] = useState<string | null>(null);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const draftCollection = useRef<string | null>(null);
  const [missingCollection, setMissingCollection] = useState(false);
  const [openedCollection, setOpenedCollection] = useState<string>();
  const collectionLoad = useRef(0);
  const collectionReady = !addressCollection || openedCollection === addressCollection;
  const unnamed = english ? 'Untitled packing list' : 'Recogida sin nombre';
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirmDelete, setConfirmDelete] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const [checkTop, setCheckTop] = useState(0);
  useEffect(() => {
    if (!kits.data) return;
    const complete = !kitQuery.trim() && kitOffset === 0 && kits.data.total <= kits.data.kits.length;
    const retained = reconcileKitSelection(selectedKits, kits.data.kits, complete);
    if (retained !== selectedKits) {
      setSelectedKits(retained);
      if (!collectionId && check?.kits) clearCheck();
    }
  }, [kits.data, selectedKits, kitQuery, kitOffset]);
  useEffect(() => {if (!addressCollection && check && checkTop) scroll.current?.scrollTo({y: Math.max(0, checkTop - 12), animated: false});}, [addressCollection, check, checkTop]);
  const items = inventory.data || [];
  const now = useNow('kit', kitId);
  const arriving = Object.values(now).filter(c => c.op === 'insert' && /^requests\/[^/]+$/.test(c.path));
  const itemById = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const matches = useMemo(() => rankSearch(items, search).filter(item => !requests.some(row => row.item_id === item.id)), [items, search, requests]);
  const reservationLines = reservationLineProgress(reservation);
  const missingLines = reservationLines.filter(({ line }) => line.missing > 0);
  const unpickedLines = reservationLines.filter(({ toPick }) => toPick);
  const hasPicks = Object.values(reservation?.picks ?? {}).some(line => Object.keys(line).length > 0);
  const hasAllocations = reservationLines.some(({ line }) => line.allocations.length > 0);
  const filters = [
    { id: 'all', label: english ? 'All lines' : 'Todas las líneas', lines: reservationLines },
    { id: 'missing', label: english ? 'Shortages' : 'Con faltantes', lines: missingLines },
    { id: 'toPick', label: english ? 'To pick' : 'Por recoger', lines: unpickedLines },
  ] as const;
  const visibleReservationLines = finishedAt === null
    ? filters.find(filter => filter.id === reservationFilter)?.lines ?? reservationLines
    : reservationLines;
  const gathered = check?.items.reduce((sum, item) => sum + (collected[item.item_id] ?? 0), 0) || 0;
  const collectable = check?.items.reduce((sum, row) => sum + Math.max(collected[row.item_id] ?? 0, row.to_pack ?? 0), 0) ?? 0;
  const clearCheck = () => {
    collectionLoad.current += 1;
    setCheck(null);
    setReservation(null);
    setChangingLocation(false);
    setReservationFilter('all');
    setFinishedAt(null);
    setCollected({});
    setStockChanged(false);
    setMissingCollection(false);
    setOpenedCollection(undefined);
    setCollectionName(null);
    setCollectionId(null);
    draftCollection.current = null;
  };

  async function run(work: () => Promise<void>) {
    if (busy) return false;
    setBusy(true); setError('');
    try { await work(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : tr('No se pudo completar la operación.', 'The operation could not be completed.')); return false; }
    finally { setBusy(false); }
  }
  function clearAddress() {
    if (addressId || addressCollection) router.setParams({ kit: '', collection: '', resume: '', from: '' });
  }
  function startNew() {
    clearAddress();
    setCombining(false);
    setSelectedKits([]);
    setKitId(null); setName(''); setNotes(''); setRequests([]); setSearch(''); setError(''); setConfirmDelete(false); clearCheck();
    scroll.current?.scrollTo({y: 0, animated: false});
  }
  function applyKit(kit: PackingKit) {
    setKitId(kit.id); setName(kit.name); setNotes(kit.notes || '');
    setRequests(kit.requests.map(row => ({item_id: row.item_id, quantity: String(row.quantity)})));
    setSearch(''); setConfirmDelete(false); clearCheck();
  }
  useEffect(() => {
    if (addressedKit.data && appliedAddress.current !== addressId) {
      appliedAddress.current = addressId ?? null;
      setCombining(false);
      applyKit(addressedKit.data.kit);
    } else if (!addressId) appliedAddress.current = null;
  }, [addressId, addressedKit.data]);
  const load = (id: string) => run(async () => {
    const { kit } = await getKit(id);
    clearAddress();
    applyKit(kit);
  });
  function updateRequests(rows: RequestRow[]) {setRequests(rows); clearCheck();}
  const requestValues = () => requests.map(row => ({item_id: row.item_id, quantity: Number(row.quantity)}));
  const save = () => run(async () => {
    const result = await saveKit(name.trim(), notes, requestValues(), kitId || undefined);
    setKitId(result.kit.id); setName(result.kit.name);
    setRequests(result.kit.requests.map(row => ({item_id: row.item_id, quantity: String(row.quantity)})));
    await qc.invalidateQueries({queryKey: ['packingKits']});
    toast(result.status === 'unchanged' ? tr('El kit ya estaba guardado', 'The kit was already saved') : tr('Kit guardado', 'Kit saved'));
  });
  const inspect = () => run(async () => {clearCheck(); setCheck(await checkPacking(requestValues()));});
  const inspectKits = () => run(async () => {clearCheck(); setCheck(await checkKits(selectedKits.map(kit => kit.id)));});
  const resume = (id: string) => run(async () => {
    const load = ++collectionLoad.current;
    const response = await (async () => {
      const { progress: open, check: current } = await packingProgress({ collection: id });
      const archive = open ? undefined : await reservationStatus(id);
      return { progress: open ?? archive?.progress, current, finished: archive?.finished_at };
    })().catch(error => {
      if (load !== collectionLoad.current) return null;
      throw error;
    });
    if (!response || load !== collectionLoad.current) return;
    const { progress, current, finished } = response;
    if (!progress || (!current && !progress.reservation)) {
      clearCheck();
      setOpenedCollection(id);
      setMissingCollection(true);
      return;
    }
    draftCollection.current = null;
    setOpenedCollection(id);
    setMissingCollection(false);
    if (collectionId !== progress.id) setReservationFilter('all');
    setCollectionId(progress.id);
    setCollectionName(progress.name);
    setCheck(current);
    setReservation(progress.reservation ?? null);
    setFinishedAt(finished ?? null);
    setCollected(progress.collected ?? {});
    setStockChanged(current?.items.some(row => row.available !== progress.availability[row.item_id]) ?? false);
  });
  const saveCollection = () => run(async () => {
    if (!check) return;
    const id = collectionId ?? (draftCollection.current ??= newId());
    const heading = collectionName?.trim() || check.kits?.map(kit => kit.name).join(' + ') || name.trim() || unnamed;
    await packingProgress({
      action: 'save', collection: id, name: heading, collected,
      requests: check.items.map(row => ({ item_id: row.item_id, quantity: row.requested })),
    });
    setCollectionId(id);
    setCollectionName(heading);
    setStockChanged(false);
    await saved.refetch();
    toast(english ? 'Packing progress saved' : 'Recogida guardada');
  });
  const requestedResume = useRef<string | null>(null);
  useEffect(() => {
    if (!addressCollection) requestedResume.current = null;
    if (connected && !busy && addressCollection && requestedResume.current !== addressCollection) {
      requestedResume.current = addressCollection;
      void resume(addressCollection);
    }
  }, [connected, busy, addressCollection]);
  const recordPick = async (index: number, item: string, quantity: number) => {
    if (!collectionId) return false;
    return run(async () => {
      const result = await recordReservationPick(collectionId, index, item, quantity);
      setReservation(result.progress.reservation ?? null);
      void qc.invalidateQueries({ queryKey: ['reservation-rooms', collectionId] });
    });
  };
  const pickAll = (room?: string) => run(async () => {
    if (!collectionId) return;
    const result = await pickReservedStock(collectionId, room);
    setReservation(result.progress.reservation ?? null);
    void qc.invalidateQueries({ queryKey: ['reservation-rooms', collectionId] });
  });
  const refreshReservation = (reopen = false, destination?: LocationValue, wholeHome?: boolean) => run(async () => {
    if (!collectionId) return;
    let place: StockRef | undefined;
    if (destination) {
      const row = destination.containerId ? await data.getContainer(destination.containerId)
        : destination.roomId ? await data.getRoom(destination.roomId) : null;
      if (!row) throw new Error(english ? 'That location is unavailable.' : 'La ubicación ya no está disponible.');
      place = { uri: `hoard://homehoard/${destination.containerId ? 'container' : 'room'}/${encodeURIComponent(row.id)}`,
        revision: String(row.updated_at) };
    }
    const result = await refreshPackingReservation(collectionId, reopen, place, wholeHome);
    setReservation(result.progress.reservation ?? null);
    if (reopen) {
      consumptionAttempt.current = null;
      setFinishedAt(null);
      void qc.invalidateQueries({ queryKey: ['reservation-history'] });
    }
    await saved.refetch();
    void qc.invalidateQueries({ queryKey: ['reservation-restock', collectionId] });
    void qc.invalidateQueries({ queryKey: ['reservation-alternatives', collectionId] });
    void qc.invalidateQueries({ queryKey: ['reservation-rooms', collectionId] });
    toast(reopen ? (english ? 'Reservation reopened' : 'Reserva reabierta') : destination
      ? (english ? 'Reservation location changed' : 'Ubicación de la reserva actualizada')
      : (english ? 'Reservation updated' : 'Reserva actualizada'));
  });
  const finishAndConsume = () => run(async () => {
    if (!collectionId) return;
    if (consumptionAttempt.current?.collection !== collectionId) {
      consumptionAttempt.current = { collection: collectionId, id: newId() };
    }
    const result = await consumeReservation(collectionId, consumptionAttempt.current.id);
    if (result.status !== 'done') {
      if (result.issues?.length) {
        const labels = result.issues.map(issue => issue.name).join(', ');
        throw new Error(english ? `There is not enough stock to deduct: ${labels}` : `No hay existencias suficientes para descontar: ${labels}`);
      }
      throw new Error(english ? 'There is no picked stock to deduct.' : 'No hay material recogido que descontar.');
    }
    setReservation(result.progress.reservation ?? null);
    setFinishedAt(result.progress.deleted_at ?? null);
    setReservationFilter('all');
    void refreshFromServer().catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ['reservation-history'] });
    void qc.invalidateQueries({ queryKey: ['restock'] });
    void qc.invalidateQueries({ queryKey: ['stock-overview'] });
    await saved.refetch();
    toast(english ? 'Picked materials deducted' : 'Material recogido descontado');
  });
  const finishCollection = () => run(async () => {
    if (!collectionId) return;
    await packingProgress({ action: 'clear', collection: collectionId });
    await saved.refetch();
    if (reservation) {
      const closed = await reservationStatus(collectionId);
      setFinishedAt(closed.finished_at ?? null);
      setReservationFilter('all');
      void qc.invalidateQueries({ queryKey: ['reservation-history'] });
    } else {
      clearAddress();
      clearCheck();
    }
    toast(english ? 'Packing list finished' : 'Recogida terminada');
  });
  function toggleKit(kit: KitSummary) {
    const exists = selectedKits.some(value => value.id === kit.id);
    if (!exists && selectedKits.length >= 50) {setError(tr('Puedes combinar hasta 50 kits a la vez.', 'You can combine up to 50 kits at a time.')); return;}
    setSelectedKits(exists ? selectedKits.filter(value => value.id !== kit.id) : [...selectedKits, kit]);
    clearCheck(); setError('');
  }
  const remove = () => run(async () => {
    await deleteKit(kitId!); startNew(); await qc.invalidateQueries({queryKey: ['packingKits']}); toast(tr('Kit borrado', 'Kit deleted'));
  });
  const editable = connected && !busy && (!addressId || kitId === addressId);
  if (!addressCollection && addressId && addressedKit.isError && kitId !== addressId) {
    const missing = addressedKit.error instanceof ServerError && addressedKit.error.code === 'not_found';
    return <FamilyDetailState back={clearAddress} retry={missing ? undefined : () => { void addressedKit.refetch(); }} />;
  }

  const leave = () => { clearAddress(); clearCheck(); setError(''); };
  return <Page scrollRef={scroll} title={addressCollection ? collectionName || (reservation ? tr('Reserva', 'Reservation') : tr('Recogida', 'Packing list')) : tr('Kits y equipo', 'Kits and gear')} back={addressCollection ? leave : undefined} above={kitId && !addressCollection ? <Proposals key={kitId} uri={placeUri('kit', kitId)} /> : undefined}
    count={!addressCollection && kits.data ? kits.data.total : null}
    tools={addressCollection ? undefined : [
      { label: tr('Nuevo kit', 'New kit'), icon: 'add', primary: true, disabled: busy, onPress: startNew },
      { label: combining ? tr('Volver al editor', 'Back to the editor') : tr('Combinar kits', 'Combine kits'), disabled: !editable || (!kits.data?.kits.length && !selectedKits.length), onPress: () => { setCombining(!combining); clearCheck(); setError(''); } },
      connected && { label: showHistory ? tr('Ocultar reservas terminadas', 'Hide finished reservations') : historyTitle, menu: true, disabled: busy, onPress: () => setShowHistory((value) => !value) },
    ]}><View style={styles.content}><Inset.Provider value>
    {addressCollection ? null : <>
    {saved.isError ? (
      <View style={styles.saved}>
        <Text accessibilityRole="alert" style={styles.error}>
          {english ? 'Saved packing lists could not be loaded.' : 'No se han podido cargar las recogidas guardadas.'}
        </Text>
        <Action label={english ? 'Retry' : 'Reintentar'} disabled={saved.isFetching} onPress={() => { void saved.refetch(); }} />
      </View>
    ) : null}
    {saved.data?.collections.length ? (
      <View style={styles.saved}>
        <Text accessibilityRole="header" style={styles.section}>{english ? 'Saved packing lists' : 'Recogidas guardadas'}</Text>
        <View>
          {saved.data.collections.map(row => (
            <NavRow key={row.id} icon="checkbox-outline" title={row.name || unnamed}
              onPress={() => router.setParams({ kit: '', collection: row.id, resume: '', from: '' })} />
          ))}
        </View>
      </View>
    ) : null}
    {connected && showHistory ? <View style={styles.saved}>
      <Text accessibilityRole="header" style={styles.section}>{historyTitle}</Text>
      {showHistory ? history.isPending ? <Text style={styles.help}>{english ? 'Loading reservations…' : 'Cargando reservas…'}</Text> :
        history.isError ? <Action label={english ? 'Retry' : 'Reintentar'} onPress={() => void history.refetch()} /> :
          history.data.history.length ? history.data.history.map(row => <NavRow key={row.id} icon="checkbox-outline" title={row.name || unnamed}
            subtitle={new Date(row.finished_at).toLocaleDateString(english ? 'en-GB' : 'es-ES')}
            onPress={() => router.setParams({ kit: '', collection: row.id, resume: '' })} />)
            : <Text style={styles.help}>{english ? 'There are no finished reservations.' : 'Aún no hay reservas terminadas.'}</Text>
        : null}
      {showHistory && history.data?.has_more ? <Action label={english ? 'Show older reservations' : 'Ver reservas anteriores'}
        disabled={history.isFetching} onPress={() => setHistoryLimit(value => value + 20)} /> : null}
    </View> : null}
    </>}
    {collectionReady && missingCollection ? (
      <Text accessibilityLiveRegion="polite" style={styles.notice}>
        {english ? 'This packing list is no longer available.' : 'Esta recogida ya no está disponible.'}
      </Text>
    ) : null}
    {!connected && sync.mode !== 'connecting' ? <Text style={styles.notice}>{english
      ? 'Open HomeHoard on the computer to load packing lists.'
      : 'Abre HomeHoard en el ordenador para cargar las recogidas.'}</Text> : null}
    {error && (!combining || addressCollection) ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {addressCollection && !collectionReady && error && connected && !busy
      ? <Action label={english ? 'Retry' : 'Reintentar'} onPress={() => void resume(addressCollection)} /> : null}
    {(busy || addressedKit.isLoading || (!collectionReady && !error && (connected || sync.mode === 'connecting')))
      ? <View style={styles.busy}><ActivityIndicator color={colors.accent}/><Text style={styles.help}>{english ? 'Loading the packing list…' : 'Procesando la lista…'}</Text></View> : null}
    {collectionReady && reservation ? <View style={styles.saved}>
      <FamilyArrival active={from === 'hoard'} title={collectionName || unnamed}>
        <Text accessibilityRole="header" style={styles.section}>{finishedAt === null ? (english ? 'Reserved stock' : 'Material reservado')
          : (english ? 'Finished reservation' : 'Reserva terminada')}</Text>
      </FamilyArrival>
      {finishedAt === null ? null : <Text style={styles.help}>{new Date(finishedAt).toLocaleString(english ? 'en-GB' : 'es-ES')}</Text>}
      {collectionId ? <CopyFamilyLink label={english ? 'Copy reservation link' : 'Copiar enlace de la reserva'}
        link={`hoard://homehoard/collection/${encodeURIComponent(collectionId)}`} english={english} /> : null}
      <NavRow icon="location-outline" title={shortPlace(reservation.place_name)} onPress={() => {
        const id = stockRefId(reservation.place);
        router.push(reservation.place.uri.includes('/container/') ? `/container/${id}` : `/room/${id}`);
      }} />
      {reservation.whole_home ? <Text style={styles.help}>{english
        ? 'Reserved stock comes from the whole home. Deliveries still go to the location above.'
        : 'La reserva usa existencias de toda la vivienda. Las entregas conservan el destino indicado arriba.'}</Text> : null}
      {finishedAt === null ? <Action label={reservation.whole_home
        ? (english ? 'Use only this location' : 'Usar solo esta ubicación')
        : (english ? 'Include the whole home' : 'Incluir toda la vivienda')}
        disabled={busy} onPress={() => refreshReservation(false, undefined, !reservation.whole_home)} /> : null}
      {finishedAt === null ? changingLocation
        ? <LocationPicker openOnMount language={english ? 'en' : 'es'} value={{ roomId: null, containerId: null, label: '' }}
          onDismiss={() => setChangingLocation(false)} onChange={destination => {
            setChangingLocation(false);
            void refreshReservation(false, destination);
          }} />
        : <Action label={english ? 'Change reservation location' : 'Cambiar ubicación de la reserva'}
          disabled={busy} onPress={() => setChangingLocation(true)} />
        : null}
      {finishedAt === null && collectionId && missingLines.length > 0
        ? <ReservationAlternatives key={collectionId} collection={collectionId} place={reservation.place}
          language={english ? 'en' : 'es'} busy={busy} onChoose={destination => refreshReservation(false, destination)} />
        : null}
      <FamilyRef value={stockRefLink(reservation.plan)} style={styles.help} />
      {collectionId ? <ReservationRestock key={collectionId} collection={collectionId} name={collectionName || unnamed}
        finished={finishedAt !== null} hasShortages={missingLines.length > 0}
        version={sync.version} language={english ? 'en' : 'es'} /> : null}
      {finishedAt === null && hasAllocations ? unpickedLines.length
        ? <Action label={english ? 'Mark all reserved stock as picked' : 'Marcar todo lo reservado como recogido'} primary disabled={busy} onPress={() => pickAll()} />
        : <Text accessibilityLiveRegion="polite" style={styles.help}>{english ? 'All reserved stock is picked.' : 'Todo el material reservado está recogido.'}</Text>
        : null}
      {finishedAt === null && collectionId && unpickedLines.length > 0
        ? <ReservationRooms key={collectionId} collection={collectionId} language={english ? 'en' : 'es'} disabled={busy} onPick={pickAll} />
        : null}
      {finishedAt === null && reservationLines.length > 0
        ? <Segmented value={reservationFilter} onChange={setReservationFilter} options={filters.map(filter => ({ key: filter.id as ReservationFilter, label: `${filter.label} (${filter.lines.length})` }))} />
        : null}
      {!visibleReservationLines.length && reservationFilter !== 'all' ? <Text style={styles.help} accessibilityLiveRegion="polite">
        {reservationFilter === 'missing' ? (english ? 'There are no shortages.' : 'No falta material.')
          : (english ? 'There is no reserved stock left to pick.' : 'No queda material reservado por recoger.')}
      </Text> : null}
      {visibleReservationLines.map(({ line, index }) => {
        const picked = reservation.picks?.[index] ?? {};
        const assigned = new Map(line.allocations.map(slot => [stockRefId(slot.item), slot]));
        const slotIds = new Set([...assigned.keys(), ...Object.keys(picked)]);
        return <View key={`${line.line_id}-${index}`} style={styles.saved}>
          <Text style={styles.itemName}>{line.name}</Text>
          <Text style={styles.help}>{finishedAt === null ? (english ? 'Reserved' : 'Reservado') : (english ? 'Reserved at closure' : 'Reservado al cerrar')}: {line.reserved} {line.unit}{line.missing ? tr(`, faltan ${line.missing} ${line.unit}`, `, ${line.missing} ${line.unit} short`) : ''}</Text>
          {[...slotIds].map(id => <ReservationPick key={id} slot={assigned.get(id) ?? picked[id]} unit={line.unit} english={english} busy={busy}
            allocated={assigned.get(id)?.quantity ?? 0} picked={picked[id]?.quantity ?? 0} finished={finishedAt !== null} onPick={quantity => recordPick(index, id, quantity)} />)}
        </View>;
      })}
      {reservation.consumptions?.length ? <View style={styles.saved}>
        <Text accessibilityRole="header" style={styles.itemName}>{english ? 'Materials deducted' : 'Material descontado'}</Text>
        {reservation.consumptions.map(entry => <View key={entry.used_at} style={styles.saved}>
          <Text style={styles.help}>{new Date(entry.used_at).toLocaleString(english ? 'en-GB' : 'es-ES')}</Text>
          {entry.lines.map(line => <Text style={styles.help} key={line.item.uri}>
            {line.name}: {line.quantity.toLocaleString(english ? 'en-GB' : 'es-ES')} {line.unit}
          </Text>)}
        </View>)}
      </View> : null}
      {finishedAt === null ? <View style={styles.actions}>
        <Action label={english ? 'Update reservation' : 'Actualizar reserva'} primary disabled={busy} onPress={() => refreshReservation()} />
        <Action label={english ? 'Finish and release stock' : 'Terminar y liberar existencias'} disabled={busy} onPress={finishCollection} />
        {hasPicks ? <Action label={english ? 'Finish and deduct picked materials' : 'Terminar y descontar lo recogido'}
          disabled={busy} onPress={finishAndConsume} /> : null}
      </View> : <Action label={english ? 'Reopen reservation' : 'Reabrir reserva'} primary disabled={busy} onPress={() => refreshReservation(true)} />}
    </View> : null}
    {!addressCollection ? <View style={[styles.columns, width >= 850 && styles.wide]}>
      <View style={[styles.saved, width >= 850 && {width: 245}]}>
        <Text accessibilityRole="header" style={styles.section}>{tr('Kits guardados', 'Saved kits')}</Text>
        <Field label={tr('Buscar kits guardados', 'Find saved kits')}><Input accessibilityLabel={tr('Buscar kits guardados', 'Find saved kits')} value={kitQuery} maxLength={200}
          editable={editable} placeholder={tr('Nombre o notas', 'Name or notes')} onChangeText={value => {setKitQuery(value); setKitOffset(0);}}/></Field>
        {!!kitQuery && <Button small variant="ghost" label={tr('Limpiar búsqueda', 'Clear search')} name={tr('Limpiar búsqueda de kits', 'Clear kit search')} disabled={!editable} onPress={() => {setKitQuery(''); setKitOffset(0);}}/>}
        {kits.isLoading && <Text style={styles.help}>{tr('Cargando kits…', 'Loading kits…')}</Text>}
        {kits.error && <><Text accessibilityRole="alert" style={styles.error}>{kits.error.message}</Text><Action label={tr('Reintentar', 'Retry')} disabled={!editable || kits.isFetching} onPress={() => {void kits.refetch();}}/></>}
        {connected && !kits.isLoading && !kits.error && !kits.data?.kits.length && <Text style={styles.help}>{kitQuery.trim() ? tr('Ningún kit con ese nombre o nota.', 'No kit with that name or note.') : kitOffset ? tr('Esta página ya no tiene kits. Vuelve a la anterior.', 'This page has no kits left. Go back to the previous one.') : tr('Aún no hay kits. Elige los objetos y guarda tu primera lista.', 'No kits yet. Choose the items and save your first list.')}</Text>}
        {kits.data?.kits.map(kit => <Pressable key={kit.id} accessibilityRole={combining ? 'checkbox' : 'button'}
          accessibilityLabel={combining ? tr(`Incluir ${kit.name}`, `Include ${kit.name}`) : undefined}
          {...(combining ? {'aria-checked': selectedKits.some(value => value.id === kit.id)} : {'aria-selected': kit.id === kitId})} aria-disabled={!editable}
          disabled={!editable} onPress={() => combining ? toggleKit(kit) : load(kit.id)} style={[styles.kitRow, (combining ? selectedKits.some(value => value.id === kit.id) : kit.id === kitId) && styles.selectedKit]}>
          <Ionicons name={combining ? selectedKits.some(value => value.id === kit.id) ? 'checkbox' : 'square-outline' : 'bag-handle-outline'} color={(combining ? selectedKits.some(value => value.id === kit.id) : kit.id === kitId) ? colors.accent : colors.textDim} size={20}/>
          <Text style={[styles.itemName, {flex: 1}]} numberOfLines={1}>{kit.name}</Text><View><Text style={styles.help}>{kinds(kit.items)}</Text></View>
        </Pressable>)}
        {kits.data && (kitOffset > 0 || kits.data.has_more) ? <View style={styles.actions}>
          <Action label={tr('Anteriores', 'Previous')} accessibilityLabel={tr('Kits anteriores', 'Previous kits')} disabled={!editable || kits.isFetching || kitOffset === 0} onPress={() => setKitOffset(Math.max(0, kitOffset - pageSize))}/>
          <Action label={tr('Siguientes', 'Next')} accessibilityLabel={tr('Kits siguientes', 'Next kits')} disabled={!editable || kits.isFetching || !kits.data?.has_more} onPress={() => setKitOffset(kitOffset + pageSize)}/>
        </View> : null}
        {kitId && !kits.data?.kits.some(kit => kit.id === kitId) && <Text style={styles.help}>{tr('El kit abierto sigue en el editor aunque no aparezca en esta página.', 'The open kit stays in the editor even if it is not on this page.')}</Text>}
      </View>
      {combining ? <View style={styles.editor}>
        <Text accessibilityRole="header" style={styles.section}>{tr('Preparar varios kits', 'Prepare several kits')}</Text>
        <Text style={styles.help}>{tr('Elige los kits que necesitas a la vez: lo que comparten se suma.', 'Choose the kits you need at the same time: what they share is added up.')}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.itemName}>{tr('Kits elegidos', 'Chosen kits')}: {selectedKits.length}</Text>
        {selectedKits.map(kit => <View key={kit.id} style={styles.selectionRow}><Text style={[styles.help, {flex: 1, minWidth: 100}]}>{kit.name}</Text>
          <Action label={tr('Quitar', 'Remove')} accessibilityLabel={tr(`Quitar ${kit.name} de la selección`, `Remove ${kit.name} from the selection`)} disabled={!editable} onPress={() => toggleKit(kit)}/></View>)}
        <View style={styles.actions}><Action label={tr('Comprobar selección', 'Check the selection')} primary onPress={inspectKits} disabled={!editable || !selectedKits.length}/></View>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      </View> : <View style={styles.editor} testID={`packing-kit-${kitId || 'new'}`}>
        <FamilyArrival active={from === 'hoard' && !!addressId && addressId === kitId} title={addressedKit.data?.kit.name ?? ''}>
          <Text accessibilityRole="header" style={styles.section}>{kitId ? tr('Editar kit', 'Edit kit') : tr('Preparar un kit', 'Prepare a kit')}</Text>
        </FamilyArrival>
        <View {...proposed('name')}><Field label={tr('Nombre del kit', 'Kit name')}><Input accessibilityLabel={tr('Nombre del kit', 'Kit name')} value={name} onChangeText={setName} editable={editable} maxLength={160} placeholder={tr('Por ejemplo: equipo de fin de semana', 'For example: weekend gear')}/></Field><NowUnder change={now.name}/></View>
        <View {...proposed('note')}><Field label={tr('Notas', 'Notes')}><Input accessibilityLabel={tr('Notas del kit', 'Kit notes')} value={notes} onChangeText={setNotes} editable={editable} multiline placeholder={tr('Recordatorios para preparar este equipo', 'Reminders for preparing this gear')} style={{minHeight: 65}}/></Field><NowUnder change={now.note}/></View>
        <View style={styles.sectionHeading}><Text accessibilityRole="header" style={styles.section}>{tr('Objetos y cantidades', 'Items and quantities')}</Text><Text style={styles.help}>{requests.length ? kinds(requests.length) : ''}</Text></View>
        {!requests.length && <Text style={styles.help}>{tr('Busca un objeto de tu inventario y añádelo a la lista.', 'Find an item in your inventory and add it to the list.')}</Text>}
        {requests.map(row => {
          const item = itemById.get(row.item_id);
          return <View key={row.item_id} style={styles.requestRow} {...proposed(`requests/${row.item_id}`)}>
            <View style={{flex: 1, minWidth: 90}}><Text style={[styles.itemName, now[`requests/${row.item_id}`]?.op === 'delete' && marks.del]}>{item?.name || gone(row.item_id)}</Text>
              <Text style={styles.help}>{item ? [item.roomName, item.containerName].filter(Boolean).join(' › ') : tr('Se conserva su referencia para que puedas corregir el kit.', 'Its reference is kept so that you can correct the kit.')}</Text></View>
            <Input accessibilityLabel={tr(`Cantidad de ${item?.name || row.item_id}`, `Quantity of ${item?.name || row.item_id}`)} keyboardType="numeric" value={row.quantity} editable={editable} style={styles.quantity}
              onChangeText={quantity => updateRequests(requests.map(value => value.item_id === row.item_id ? {...value, quantity} : value))}/>
            {now[`requests/${row.item_id}/quantity`] ? <Now change={now[`requests/${row.item_id}/quantity`]} style={styles.help}/> : null}
            <IconButton icon="close" label={tr(`Quitar ${item?.name || row.item_id}`, `Remove ${item?.name || row.item_id}`)} disabled={!editable}
              onPress={() => updateRequests(requests.filter(value => value.item_id !== row.item_id))}/>
          </View>;
        })}
        {arriving.map(c => { const row = c.after as {name?: string; quantity?: number}; return <View key={c.id} style={styles.requestRow} {...proposed(c.path)}>
          <Text style={[styles.itemName, marks.ins]}>{row.quantity && row.quantity > 1 ? `${row.name} ×${row.quantity}` : row.name}</Text></View>; })}
        <Field label={tr('Añadir objetos del inventario', 'Add items from the inventory')}><Input accessibilityLabel={tr('Buscar objetos para el kit', 'Find items for the kit')} value={search} onChangeText={setSearch} editable={editable} placeholder={tr('Nombre, etiqueta o ubicación', 'Name, tag or place')}/></Field>
        {inventory.error && <Text style={styles.error}>{inventory.error.message}</Text>}
        <View>{(search.trim() || requests.length < 1 ? matches.slice(0, 8) : []).map(item => <NavRow key={item.id} icon="add" title={item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name} subtitle={[item.roomName, item.containerName].filter(Boolean).join(' › ')}
          onPress={() => {if (editable) {updateRequests([...requests, {item_id: item.id, quantity: '1'}]); setSearch('');}}}/>)}</View>
        {inventory.isLoading && <Text style={styles.help}>{tr('Cargando objetos…', 'Loading items…')}</Text>}
        {!inventory.isLoading && !inventory.error && !matches.length && <Text style={styles.help}>{normalizeText(search).trim() ? tr('Nada más con ese nombre.', 'Nothing else with that name.') : tr('Todos los objetos están ya en la lista.', 'Every item is already on the list.')}</Text>}
        <View style={styles.actions}>
          <Action label={tr('Guardar kit', 'Save kit')} onPress={save} primary disabled={!editable || !name.trim() || !requests.length}/>
          <Action label={tr('Comprobar existencias', 'Check stock')} onPress={inspect} disabled={!editable || !requests.length}/>
          {kitId && <Action label={confirmDelete ? tr('Confirmar borrado', 'Confirm deletion') : tr('Borrar kit', 'Delete kit')} danger disabled={!editable} onPress={() => confirmDelete ? remove() : setConfirmDelete(true)}/>}
          {confirmDelete && <Action label={tr('Cancelar borrado', 'Cancel deletion')} onPress={() => setConfirmDelete(false)} disabled={busy}/>}
        </View>
      </View>}
    </View> : null}
    {collectionReady && check && <View style={styles.check} onLayout={event => setCheckTop(event.nativeEvent.layout.y)}>
      <FamilyArrival active={from === 'hoard' && !!addressCollection && addressCollection === collectionId}
        title={collectionName || unnamed}>
        <Text accessibilityRole="header" style={styles.section}>{english ? 'Packing list' : 'Lista de recogida'}</Text>
      </FamilyArrival>
      {check.kits && <Text style={styles.help}>{check.kits.map(kit => kit.name).join(', ')}</Text>}
      <Text style={[styles.verdict, {color: check.ready ? colors.good : colors.warn}]}>
        {!check.totals_complete ? tr('De algunos objetos no se sabe cuántos hay.', 'For some items the quantity is not known.') : check.ready ? tr('Está todo.', 'Everything is there.') : check.missing_total === 1 ? tr('Falta 1 unidad.', '1 unit is missing.') : tr(`Faltan ${check.missing_total} unidades.`, `${check.missing_total} units are missing.`)}
      </Text>
      {stockChanged ? <Text style={styles.help}>{english ? 'Stock changed since this list was saved.' : 'Las existencias han cambiado desde que guardaste la lista.'}</Text> : null}
      <Input accessibilityLabel={english ? 'Packing list name' : 'Nombre de la recogida'}
        placeholder={english ? 'Packing list name' : 'Nombre de la recogida'} value={collectionName ?? ''}
        onChangeText={setCollectionName} />
      <View style={styles.actions}>
        <Action label={english ? 'Save packing progress' : 'Guardar recogida'} onPress={saveCollection} disabled={busy} />
        {collectionId ? <Action label={english ? 'Finish saved packing list' : 'Terminar recogida guardada'} onPress={finishCollection} disabled={busy} /> : null}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.progress}>{check.totals_complete ? tr(`${gathered} de ${collectable} recogidas`, `${gathered} of ${collectable} picked`) : tr(`${gathered} recogidas`, `${gathered} picked`)}</Text>
      {check.items.map(item => <View key={item.item_id} style={styles.packingRow}>
        <Pressable testID={`collected-${item.item_id}`} accessibilityRole="checkbox" accessibilityLabel={tr(`Recoger ${item.to_pack || 0} de ${item.name || item.item_id}`, `Pick ${item.to_pack || 0} of ${item.name || item.item_id}`)}
          aria-checked={!!collected[item.item_id]} disabled={!item.to_pack && !collected[item.item_id]}
          onPress={() => setCollected({...collected, [item.item_id]: collected[item.item_id] ? 0 : item.to_pack ?? 0})} style={styles.iconButton}>
          <Ionicons name={collected[item.item_id] ? 'checkbox' : 'square-outline'} size={25} color={collected[item.item_id] ? colors.good : colors.textDim}/>
        </Pressable>
        <View style={{flex: 1}}><Text style={styles.itemName}>{item.name || gone(item.item_id)}</Text><Text style={styles.location}>{item.location ? shortPlace(item.location) : tr('Ubicación no disponible', 'Place not available')}</Text>
          <Text style={styles.help}>{tr(`Necesitas ${item.requested}, hay ${item.available ?? '?'}`, `You need ${item.requested}, there are ${item.available ?? '?'}`)}{item.missing ? tr(`, faltan ${item.missing}`, `, ${item.missing} short`) : ''}</Text>
          {item.kits?.map(kit => <Text key={kit.id} style={styles.help}>{kit.name}: {kit.quantity}</Text>)}</View>
        {item.status !== 'not_found' && <Action label={tr('Ver objeto', 'See item')} onPress={() => router.push(`/item/${item.item_id}`)}/>}
      </View>)}
    </View>}
  </Inset.Provider></View></Page>;
}

const styles = StyleSheet.create({
  content: {width: '100%', maxWidth: 1100, padding: space(3), gap: space(4)},
  help: {fontSize: type.f2, lineHeight: 19, color: colors.textDim},
  notice: {fontSize: type.f2, lineHeight: 21, color: colors.warn},
  error: {fontSize: type.f2, lineHeight: 21, color: colors.danger},
  busy: {flexDirection: 'row', gap: space(3), alignItems: 'center'},
  columns: {gap: space(6)}, wide: {flexDirection: 'row', alignItems: 'flex-start'},
  saved: {gap: space(2)}, editor: {flex: 1, gap: space(4), minWidth: 0},
  selectionRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2)},
  section: { color: colors.text, fontSize: type.f3, fontWeight: '600'},
  sectionHeading: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space(2), alignItems: 'center', marginTop: space(2)},
  kitRow: {flexDirection: 'row', alignItems: 'center', gap: space(2.5), paddingHorizontal: space(2), minHeight: size.row, borderRadius: radius.sm},
  selectedKit: {backgroundColor: colors.chosen},
  itemName: {fontSize: type.f2, lineHeight: 21, fontWeight: '600', color: colors.text},
  requestRow: {flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(2), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  quantity: {width: 68, textAlign: 'center'},
  iconButton: {width: size.row, minHeight: size.row, alignItems: 'center', justifyContent: 'center'},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: space(3), marginTop: space(2)},
    check: {marginTop: space(3), paddingTop: space(5), gap: space(3), borderTopWidth: 1, borderColor: colors.border},
  verdict: {fontSize: type.f2, lineHeight: 23, fontWeight: '600'},
  progress: {fontSize: type.f2, color: colors.text, fontWeight: '600', marginVertical: space(2)},
  packingRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), paddingVertical: space(3), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  location: {fontSize: type.f2, color: colors.textDim},
});
