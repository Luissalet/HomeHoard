import { Ionicons } from '@expo/vector-icons';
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
import { colors, fonts, radius, space } from '../src/theme';
import { Input, NavRow } from '../src/ui/components';
import { Field } from '../src/ui/form';
import { useToast } from '../src/ui/ToastProvider';

type RequestRow = {item_id: string; quantity: string};
type ReservationFilter = 'all' | 'missing' | 'toPick';

function Action({label, accessibilityLabel, onPress, disabled, primary, danger}: {
  label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel || label} aria-disabled={!!disabled}
    disabled={disabled} onPress={onPress} style={({pressed}) => [styles.action, primary && styles.primary,
      disabled && {opacity: 0.5}, pressed && {opacity: 0.75}]}>
    <Text style={[styles.actionText, primary && {color: colors.onAccent}, danger && {color: colors.danger}]}>{label}</Text>
  </Pressable>;
}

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
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar la operación.'); return false; }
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
    toast(result.status === 'unchanged' ? 'El kit ya estaba guardado' : 'Kit guardado');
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
    if (!exists && selectedKits.length >= 50) {setError('Puedes combinar hasta 50 kits a la vez. Quita alguno de la selección para añadir otro.'); return;}
    setSelectedKits(exists ? selectedKits.filter(value => value.id !== kit.id) : [...selectedKits, kit]);
    clearCheck(); setError('');
  }
  const remove = () => run(async () => {
    await deleteKit(kitId!); startNew(); await qc.invalidateQueries({queryKey: ['packingKits']}); toast('Kit borrado');
  });
  const editable = connected && !busy && (!addressId || kitId === addressId);
  if (!addressCollection && addressId && addressedKit.isError && kitId !== addressId) {
    const missing = addressedKit.error instanceof ServerError && addressedKit.error.code === 'not_found';
    return <FamilyDetailState back={clearAddress} retry={missing ? undefined : () => { void addressedKit.refetch(); }} />;
  }

  return <ScrollView ref={scroll} style={styles.screen} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    {addressCollection ? <View style={styles.actions}>
      <Action label={english ? 'Back to kits' : 'Volver a Kits'} onPress={() => {
        clearAddress();
        clearCheck();
        setError('');
      }} />
    </View> : <>
    <View style={styles.heading}>
      <View style={{flex: 1}}><Text accessibilityRole="header" style={styles.title}>Kits y equipo</Text>
        <Text style={styles.help}>Guarda una lista para un viaje, una reparación o una actividad y encuentra cada objeto antes de salir.</Text></View>
      <Action label="Nuevo kit" onPress={startNew} disabled={busy}/>
    </View>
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
        <View style={styles.actions}>
          {saved.data.collections.map(row => (
            <Action key={row.id} label={row.name || unnamed} disabled={busy}
              primary={collectionId === row.id}
              onPress={() => router.setParams({ kit: '', collection: row.id, resume: '', from: '' })} />
          ))}
        </View>
      </View>
    ) : null}
    {connected ? <View style={styles.saved}>
      <Action label={showHistory ? (english ? 'Hide finished reservations' : 'Ocultar reservas terminadas') : historyTitle}
        disabled={busy} onPress={() => setShowHistory(value => !value)} />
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
          : (english ? 'Finished reservation' : 'Reserva terminada')} · {collectionName || unnamed}</Text>
      </FamilyArrival>
      {finishedAt === null ? null : <Text style={styles.help}>{new Date(finishedAt).toLocaleString(english ? 'en-GB' : 'es-ES')}</Text>}
      {collectionId ? <CopyFamilyLink label={english ? 'Copy reservation link' : 'Copiar enlace de la reserva'}
        link={`hoard://homehoard/collection/${encodeURIComponent(collectionId)}`} english={english} /> : null}
      <NavRow icon="location-outline" title={reservation.place_name} onPress={() => {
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
      {finishedAt === null && reservationLines.length > 0 ? <View style={styles.selectionRow}>
        {filters.map(filter => {
          const selected = filter.id === reservationFilter;
          return <Pressable key={filter.id} accessibilityRole="button" accessibilityState={{ selected }}
            onPress={() => setReservationFilter(filter.id)} style={[styles.action, selected && styles.primary]}>
            <Text style={[styles.actionText, selected && { color: colors.onAccent }]}>{filter.label} · {filter.lines.length}</Text>
          </Pressable>;
        })}
      </View> : null}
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
          <Text style={styles.help}>{finishedAt === null ? (english ? 'Reserved' : 'Reservado') : (english ? 'Reserved at closure' : 'Reservado al cerrar')} · {line.reserved} {line.unit} · {english ? 'Missing' : 'Falta'} · {line.missing} {line.unit}</Text>
          {[...slotIds].map(id => <ReservationPick key={id} slot={assigned.get(id) ?? picked[id]} unit={line.unit} english={english} busy={busy}
            allocated={assigned.get(id)?.quantity ?? 0} picked={picked[id]?.quantity ?? 0} finished={finishedAt !== null} onPick={quantity => recordPick(index, id, quantity)} />)}
        </View>;
      })}
      {reservation.consumptions?.length ? <View style={styles.saved}>
        <Text accessibilityRole="header" style={styles.itemName}>{english ? 'Materials deducted' : 'Material descontado'}</Text>
        {reservation.consumptions.map(entry => <View key={entry.used_at} style={styles.saved}>
          <Text style={styles.help}>{new Date(entry.used_at).toLocaleString(english ? 'en-GB' : 'es-ES')}</Text>
          {entry.lines.map(line => <Text style={styles.help} key={line.item.uri}>
            {line.name} · {line.quantity.toLocaleString(english ? 'en-GB' : 'es-ES')} {line.unit}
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
        <Text accessibilityRole="header" style={styles.section}>Kits guardados</Text>
        <Field label="Buscar kits guardados"><Input accessibilityLabel="Buscar kits guardados" value={kitQuery} maxLength={200}
          editable={editable} placeholder="Nombre o notas" onChangeText={value => {setKitQuery(value); setKitOffset(0);}}/></Field>
        {!!kitQuery && <Action label="Limpiar búsqueda de kits" disabled={!editable} onPress={() => {setKitQuery(''); setKitOffset(0);}}/>}
        <Action label={combining ? 'Volver al editor' : 'Combinar kits'} disabled={!editable || (!kits.data?.kits.length && !selectedKits.length)}
          onPress={() => {setCombining(!combining); clearCheck(); setError('');}}/>
        {kits.isLoading && <Text style={styles.help}>Cargando kits…</Text>}
        {kits.error && <><Text accessibilityRole="alert" style={styles.error}>{kits.error.message}</Text><Action label="Reintentar lista de kits" disabled={!editable || kits.isFetching} onPress={() => {void kits.refetch();}}/></>}
        {connected && !kits.isLoading && !kits.error && !kits.data?.kits.length && <Text style={styles.help}>{kitQuery.trim() ? 'No hay kits que coincidan con la búsqueda. Prueba otro nombre o una nota.' : kitOffset ? 'Esta página ya no tiene kits. Vuelve a la anterior o limpia la búsqueda.' : 'Aún no hay kits. Elige los objetos y guarda tu primera lista.'}</Text>}
        {kits.data?.kits.map(kit => <Pressable key={kit.id} accessibilityRole={combining ? 'checkbox' : 'button'}
          accessibilityLabel={combining ? `Incluir ${kit.name}` : undefined}
          {...(combining ? {'aria-checked': selectedKits.some(value => value.id === kit.id)} : {'aria-selected': kit.id === kitId})} aria-disabled={!editable}
          disabled={!editable} onPress={() => combining ? toggleKit(kit) : load(kit.id)} style={[styles.kitRow, (combining ? selectedKits.some(value => value.id === kit.id) : kit.id === kitId) && styles.selectedKit]}>
          <Ionicons name={combining ? selectedKits.some(value => value.id === kit.id) ? 'checkbox' : 'square-outline' : 'bag-handle-outline'} color={(combining ? selectedKits.some(value => value.id === kit.id) : kit.id === kitId) ? colors.accent : colors.textDim} size={20}/>
          <View style={{flex: 1}}><Text style={styles.itemName}>{kit.name}</Text><Text style={styles.help}>{kit.items} {kit.items === 1 ? 'tipo' : 'tipos'} de objeto</Text></View>
        </Pressable>)}
        {kits.data && <Text accessibilityLiveRegion="polite" style={styles.help}>{kits.data.kits.length ? `${kitOffset + 1}–${kitOffset + kits.data.kits.length} de ${kits.data.total}` : `0 de ${kits.data.total}`} kits{kitQuery.trim() ? ' encontrados' : ' guardados'}</Text>}
        <View style={styles.actions}>
          <Action label="Anteriores" accessibilityLabel="Kits anteriores" disabled={!editable || kits.isFetching || kitOffset === 0} onPress={() => setKitOffset(Math.max(0, kitOffset - pageSize))}/>
          <Action label="Siguientes" accessibilityLabel="Kits siguientes" disabled={!editable || kits.isFetching || !kits.data?.has_more} onPress={() => setKitOffset(kitOffset + pageSize)}/>
        </View>
        {kitId && !kits.data?.kits.some(kit => kit.id === kitId) && <Text style={styles.help}>El kit abierto sigue en el editor aunque no aparezca en esta página.</Text>}
      </View>
      {combining ? <View style={styles.editor}>
        <Text accessibilityRole="header" style={styles.section}>Preparar varios kits</Text>
        <Text style={styles.help}>Selecciona los kits que necesitas a la vez. Los objetos compartidos se suman y se comparan con las mismas existencias.</Text>
        <Text accessibilityLiveRegion="polite" style={styles.itemName}>Kits seleccionados: {selectedKits.length}</Text>
        {!selectedKits.length && <Text style={styles.help}>Marca al menos un kit de la lista para comprobar el conjunto.</Text>}
        {selectedKits.map(kit => <View key={kit.id} style={styles.selectionRow}><Text style={[styles.help, {flex: 1, minWidth: 100}]}>{kit.name}</Text>
          <Action label="Quitar" accessibilityLabel={`Quitar ${kit.name} de la selección`} disabled={!editable} onPress={() => toggleKit(kit)}/></View>)}
        {!!selectedKits.length && <Text style={styles.help}>La selección se conserva al buscar o cambiar de página. Puedes combinar hasta 50 kits.</Text>}
        <View style={styles.actions}><Action label="Comprobar selección" primary onPress={inspectKits} disabled={!editable || !selectedKits.length}/></View>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Text style={styles.help}>Se usan las versiones guardadas de los kits. Tu borrador del editor se conserva al volver. Esta consulta no reserva ni descuenta objetos.</Text>
      </View> : <View style={styles.editor} testID={`packing-kit-${kitId || 'new'}`}>
        <FamilyArrival active={from === 'hoard' && !!addressId && addressId === kitId} title={addressedKit.data?.kit.name ?? ''}>
          <Text accessibilityRole="header" style={styles.section}>{kitId ? 'Editar kit' : 'Preparar un kit'}</Text>
          {addressId === kitId && addressedKit.data ? <Text style={styles.itemName}>{addressedKit.data.kit.name}</Text> : null}
        </FamilyArrival>
        <Field label="Nombre del kit"><Input accessibilityLabel="Nombre del kit" value={name} onChangeText={setName} editable={editable} maxLength={160} placeholder="Por ejemplo: equipo de fin de semana"/></Field>
        <Field label="Notas"><Input accessibilityLabel="Notas del kit" value={notes} onChangeText={setNotes} editable={editable} multiline placeholder="Recordatorios para preparar este equipo" style={{minHeight: 65}}/></Field>
        <View style={styles.sectionHeading}><Text accessibilityRole="header" style={styles.section}>Objetos y cantidades</Text><Text style={styles.help}>{requests.length} {requests.length === 1 ? 'tipo' : 'tipos'} de objeto</Text></View>
        {!requests.length && <Text style={styles.help}>Busca un objeto de tu inventario y añádelo a la lista.</Text>}
        {requests.map(row => {
          const item = itemById.get(row.item_id);
          return <View key={row.item_id} style={styles.requestRow}>
            <View style={{flex: 1, minWidth: 90}}><Text style={styles.itemName}>{item?.name || `Objeto no disponible: ${row.item_id}`}</Text>
              <Text style={styles.help}>{item ? [item.roomName, item.containerName].filter(Boolean).join(' › ') : 'Se conserva su referencia para que puedas corregir el kit.'}</Text></View>
            <Input accessibilityLabel={`Cantidad de ${item?.name || row.item_id}`} keyboardType="numeric" value={row.quantity} editable={editable} style={styles.quantity}
              onChangeText={quantity => updateRequests(requests.map(value => value.item_id === row.item_id ? {...value, quantity} : value))}/>
            <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${item?.name || row.item_id}`} disabled={!editable}
              onPress={() => updateRequests(requests.filter(value => value.item_id !== row.item_id))} style={styles.iconButton}><Ionicons name="close-outline" size={22} color={colors.textDim}/></Pressable>
          </View>;
        })}
        <Field label="Añadir objetos del inventario"><Input accessibilityLabel="Buscar objetos para el kit" value={search} onChangeText={setSearch} editable={editable} placeholder="Nombre, etiqueta o ubicación"/></Field>
        {inventory.error && <Text style={styles.error}>{inventory.error.message}</Text>}
        {matches.slice(0, 8).map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Añadir ${item.name}`} disabled={!editable}
          onPress={() => {updateRequests([...requests, {item_id: item.id, quantity: '1'}]); setSearch('');}} style={styles.searchRow}>
          <Ionicons name="add-outline" size={22} color={colors.accent}/><View style={{flex: 1}}><Text style={styles.itemName}>{item.name}</Text>
            <Text style={styles.help}>{[item.roomName, item.containerName].filter(Boolean).join(' › ')} · {item.quantity} registrados</Text></View>
        </Pressable>)}
        {inventory.isLoading && <Text style={styles.help}>Cargando objetos…</Text>}
        {!inventory.isLoading && !inventory.error && !matches.length && <Text style={styles.help}>{normalizeText(search).trim() ? 'No hay más objetos que coincidan con la búsqueda.' : 'Todos los objetos disponibles están incluidos.'}</Text>}
        {matches.length > 8 && <Text style={styles.help}>Mostrando 8 de {matches.length}. Escribe para encontrar un objeto concreto.</Text>}
        <View style={styles.actions}>
          <Action label="Guardar kit" onPress={save} primary disabled={!editable || !name.trim() || !requests.length}/>
          <Action label="Comprobar existencias" onPress={inspect} disabled={!editable || !requests.length}/>
          {kitId && <Action label={confirmDelete ? 'Confirmar borrado' : 'Borrar kit'} danger disabled={!editable} onPress={() => confirmDelete ? remove() : setConfirmDelete(true)}/>}
          {confirmDelete && <Action label="Cancelar borrado" onPress={() => setConfirmDelete(false)} disabled={busy}/>}
        </View>
      </View>}
    </View> : null}
    {collectionReady && check && <View style={styles.check} onLayout={event => setCheckTop(event.nativeEvent.layout.y)}>
      <FamilyArrival active={from === 'hoard' && !!addressCollection && addressCollection === collectionId}
        title={collectionName || unnamed}>
        <Text accessibilityRole="header" style={styles.section}>{english ? 'Packing list' : 'Lista de recogida'}</Text>
      </FamilyArrival>
      {check.kits && <Text style={styles.help}>Conjunto de {check.kits.length} {check.kits.length === 1 ? 'kit' : 'kits'}: {check.kits.map(kit => kit.name).join(' · ')}</Text>}
      <Text style={[styles.verdict, {color: check.ready ? colors.good : colors.warn}]}>
        {!check.totals_complete ? 'El inventario no permite confirmar todas las cantidades.' : check.ready ? `Hay existencias suficientes para ${collectionId ? 'la recogida' : check.kits ? 'la selección' : 'el kit'}.` : `Falta${check.missing_total === 1 ? '' : 'n'} ${check.missing_total} unidad${check.missing_total === 1 ? '' : 'es'} para completar ${collectionId ? 'la recogida' : check.kits ? 'la selección' : 'el kit'}.`}
      </Text>
      <Text style={styles.help}>Comprobación del inventario · versión {check.inventory_version}. Las marcas de recogida no cambian el inventario.</Text>
      {stockChanged ? <Text style={styles.help}>{english ? 'Stock changed since this list was saved.' : 'Las existencias han cambiado desde que guardaste la lista.'}</Text> : null}
      <Input accessibilityLabel={english ? 'Packing list name' : 'Nombre de la recogida'}
        placeholder={english ? 'Packing list name' : 'Nombre de la recogida'} value={collectionName ?? ''}
        onChangeText={setCollectionName} />
      <View style={styles.actions}>
        <Action label={english ? 'Save packing progress' : 'Guardar recogida'} onPress={saveCollection} disabled={busy} />
        {collectionId ? <Action label={english ? 'Finish saved packing list' : 'Terminar recogida guardada'} onPress={finishCollection} disabled={busy} /> : null}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.progress}>{check.totals_complete ? `${gathered} de ${collectable} unidades recogidas` : `${gathered} unidades verificadas recogidas; el total sigue incompleto`}</Text>
      {check.items.map(item => <View key={item.item_id} style={styles.packingRow}>
        <Pressable testID={`collected-${item.item_id}`} accessibilityRole="checkbox" accessibilityLabel={`Recoger ${item.to_pack || 0} de ${item.name || item.item_id}`}
          aria-checked={!!collected[item.item_id]} disabled={!item.to_pack && !collected[item.item_id]}
          onPress={() => setCollected({...collected, [item.item_id]: collected[item.item_id] ? 0 : item.to_pack ?? 0})} style={styles.iconButton}>
          <Ionicons name={collected[item.item_id] ? 'checkbox' : 'square-outline'} size={25} color={collected[item.item_id] ? colors.good : colors.textDim}/>
        </Pressable>
        <View style={{flex: 1}}><Text style={styles.itemName}>{item.name || `Objeto no disponible: ${item.item_id}`}</Text><Text style={styles.location}>{item.location || 'Ubicación no disponible'}</Text>
          <Text style={styles.help}>Necesitas {item.requested} · Disponibles {item.available ?? 'sin dato'} · Puedes recoger {item.to_pack ?? 'sin dato'} · Faltan {item.missing ?? 'sin dato'}</Text>
          {item.kits?.map(kit => <Text key={kit.id} style={styles.help}>{kit.name}: {kit.quantity} {kit.quantity === 1 ? 'unidad' : 'unidades'}</Text>)}</View>
        {item.status !== 'not_found' && <Action label="Ver objeto" onPress={() => router.push(`/item/${item.item_id}`)}/>}
      </View>)}
    </View>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.bg},
  content: {width: '100%', maxWidth: 1100, alignSelf: 'center', padding: space(5), paddingBottom: space(14), gap: space(5)},
  heading: {flexDirection: 'row', alignItems: 'flex-start', gap: space(4)},
  title: {fontFamily: fonts.serif, fontSize: 30, fontWeight: '700', color: colors.text, marginBottom: space(2)},
  help: {fontSize: 13, lineHeight: 19, color: colors.textDim},
  notice: {fontSize: 14, lineHeight: 21, color: colors.warn},
  error: {fontSize: 14, lineHeight: 21, color: colors.danger},
  busy: {flexDirection: 'row', gap: space(3), alignItems: 'center'},
  columns: {gap: space(6)}, wide: {flexDirection: 'row', alignItems: 'flex-start'},
  saved: {gap: space(2)}, editor: {flex: 1, gap: space(4), minWidth: 0},
  selectionRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2)},
  section: {fontFamily: fonts.serif, color: colors.text, fontSize: 20, fontWeight: '700'},
  sectionHeading: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space(2), alignItems: 'center', marginTop: space(2)},
  kitRow: {flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), minHeight: 52, borderRadius: radius.sm},
  selectedKit: {backgroundColor: colors.surface2},
  itemName: {fontSize: 14, lineHeight: 21, fontWeight: '600', color: colors.text},
  requestRow: {flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(2), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  quantity: {width: 68, minHeight: 44, textAlign: 'center'},
  iconButton: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  searchRow: {flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: space(2), gap: space(3), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: space(3), marginTop: space(2)},
  action: {minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space(3), backgroundColor: colors.surface2},
  primary: {backgroundColor: colors.accent, borderColor: colors.accent},
  actionText: {color: colors.text, fontWeight: '600', fontSize: 13},
  check: {marginTop: space(3), paddingTop: space(5), gap: space(3), borderTopWidth: 1, borderColor: colors.border},
  verdict: {fontSize: 16, lineHeight: 23, fontWeight: '600'},
  progress: {fontSize: 15, color: colors.text, fontWeight: '600', marginVertical: space(2)},
  packingRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(3), paddingVertical: space(3), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border},
  location: {fontSize: 14, color: colors.accent, lineHeight: 22},
});
