import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { CopyFamilyLink } from '../src/features/CopyFamilyLink';
import { FamilyRef } from '../src/features/FamilyRelated';
import { formatPurchaseMinor } from '../src/features/purchaseAmounts';
import { DeliveryReceiptLine } from '../src/features/DeliveryReceiptLine';
import { itemUri } from '../src/features/familyUri';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { flushLocal, openFamilyPaper, refreshFromServer, uiCall } from '../src/features/serverApi';
import { formatReceiptTime, purchaseReceipts, receiptLineIndex, receiptLinePayments, stockDeliveries, stockRefId, stockRefLink, type HandoffResult, type QuantityLine, type ReceiptTransport } from '../src/features/stockHandoffs';
import { colors, space, type } from '../src/theme';
import { shortPlace } from '../src/i18n';
import { useWide } from '../src/theme';
import { Button, EmptyState, IconButton, Input, NavRow } from '../src/ui/components';
import { Dialog } from '../src/ui/Dialog';
import { Field } from '../src/ui/form';
import { Block, Datum, Dim, Note, Page } from '../src/ui/Page';

const text = {
  es: { title: 'Recepciones', receive: 'Recibir bulto', back: 'Volver', search: 'Escribe el nombre de un objeto', package: 'Nombre del bulto',
    quantity: 'Cantidad recibida', unit: 'Unidad', remove: 'Quitar línea', save: 'Registrar recepción', progress: 'Registrando…',
    empty: 'Aún no hay recepciones.', missing: 'No se encuentra el justificante.', loading: 'Cargando recepciones…',
    error: 'No se ha podido cargar la recepción.', failed: 'No se ha podido registrar la recepción.', retry: 'Reintentar',
    offline: 'Abre HomeHoard en el ordenador para ver y registrar recepciones.', noMatches: 'No hay objetos con ese nombre.',
    reconcile: 'Conciliar bulto', copyReceipt: 'Copiar enlace del justificante', restockOrder: 'Abrir pedido de reposición', reservation: 'Abrir reserva de origen',
    transport: 'Consultar transporte', transportLoading: 'Consultando transporte…', transportNone: 'El bulto no tiene transporte vinculado.',
    transportError: 'No se ha podido consultar el transporte.', openTransport: 'Abrir transporte', openTransportError: 'No se ha podido abrir el transporte.',
    received: 'Recibido', history: 'Recepciones recientes', find: 'Bulto, pedido, objeto o sitio',
    clear: 'Limpiar búsqueda', noResults: 'No hay recepciones que coincidan.', next: 'Siguientes', previous: 'Anteriores', emptyHere: 'Aún no hay recepciones en esta ubicación.',
    emptyItem: 'Aún no hay recepciones para este objeto.', destination: 'Se guarda en', contents: 'Qué trae', unitDefault: 'ud' },
  en: { title: 'Deliveries', receive: 'Receive package', back: 'Back', search: 'Write the name of an item', package: 'Package name',
    quantity: 'Quantity received', unit: 'Unit', remove: 'Remove line', save: 'Record delivery', progress: 'Recording…',
    empty: 'There are no deliveries yet.', missing: 'The receipt could not be found.', loading: 'Loading deliveries…',
    error: 'Could not load the delivery.', failed: 'Could not record the delivery.', retry: 'Retry',
    offline: 'Open HomeHoard on the computer to see and record deliveries.', noMatches: 'There are no items with that name.',
    reconcile: 'Reconcile delivery', copyReceipt: 'Copy receipt link', restockOrder: 'Open replenishment order', reservation: 'Open source reservation',
    transport: 'Look up carrier shipment', transportLoading: 'Looking up carrier shipment…', transportNone: 'This receipt has no carrier shipment linked.',
    transportError: 'Could not look up the carrier shipment.', openTransport: 'Open carrier shipment', openTransportError: 'Could not open the carrier shipment.',
    received: 'Received', history: 'Recent deliveries', find: 'Package, order, item or place',
    clear: 'Clear search', noResults: 'No matching deliveries.', next: 'Next', previous: 'Previous', emptyHere: 'No deliveries have been received here yet.',
    emptyItem: 'This item has no deliveries yet.', destination: 'It goes in', contents: 'What is inside', unitDefault: 'unit' },
};

type Line = Omit<QuantityLine, 'quantity'> & { quantity: string; label: string };
type ItemChoice = { id: string; name: string; updated_at: number; location?: string; stock_unit?: string };
const toAmount = (value: string) => Number(value.replace(',', '.'));

export default function DeliveriesScreen() {
  const { item, receipt, receive, location, line } = useLocalSearchParams<{ item?: string; receipt?: string; receive?: string; location?: string; line?: string }>();
  const focusedLine = receiptLineIndex(line);
  const wide = useWide();
  const language = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es';
  const t = text[language];
  const router = useRouter();
  const data = useData();
  const client = useQueryClient();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const [form, setForm] = useState(receive === '1');
  const [place, setPlace] = useState<LocationValue>({ roomId: null, containerId: null, label: '' });
  const [label, setLabel] = useState('');
  const [search, setSearch] = useState('');
  const newItem = (name: string) => (language === 'en' ? `Add “${name}” as a new item` : `Añadir «${name}» como objeto nuevo`);
  const [lines, setLines] = useState<Line[]>([]);
  const [historyText, setHistoryText] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const pageSize = 20;
  useEffect(() => {
    const query = historyText.trim();
    if (query === historyQuery) return;
    const timer = setTimeout(() => { setHistoryQuery(query); setOffset(0); }, 200);
    return () => clearTimeout(timer);
  }, [historyText, historyQuery]);
  const attempt = useRef<{ key: string; id: string; time: string } | null>(null);

  const query = useQuery({ queryKey: ['deliveries', receipt, item, location, historyQuery, offset, sync.version], enabled: online,
    queryFn: () => stockDeliveries(receipt ? { receipt, item, location } : { item, location, q: historyQuery, offset, limit: pageSize }) });
  const locationQuery = useQuery({ queryKey: ['delivery-location', location], enabled: online && !!location,
    queryFn: () => uiCall<{ location?: { id: string; kind: string; room_id: string; path: string; name: string } }>('home_list_location', { location, limit: 1 }) });
  const itemQuery = useQuery({ queryKey: ['delivery-source', item], enabled: !!item, queryFn: async () => item ? data.getItem(item) : undefined });
  const matches = useQuery({ queryKey: ['delivery-inventory', search], enabled: online && form && search.trim().length > 1,
    queryFn: () => uiCall<{ matches: ItemChoice[] }>('home_find_item', { query: search.trim(), limit: 6 }) });

  const seededItem = useRef<string | null>(null);
  useEffect(() => {
    const source = itemQuery.data;
    if (!source || !form || seededItem.current === source.id) return;
    seededItem.current = source.id;
    setLines(current => current.length ? current : [{ line_id: newId(), item: { uri: itemUri(source.id), revision: String(source.updated_at) },
      label: source.name, quantity: '1', unit: source.stock_unit || t.unitDefault }]);
    if (!location) void data.getItemPath(source.id).then(path => {
      setPlace(current => current.roomId ? current : { roomId: source.room_id, containerId: source.container_id,
        label: path.filter(row => row.kind === 'room' || row.kind === 'container').map(row => row.name).join(' › ') });
    }).catch(() => undefined);
  }, [itemQuery.data, form, location, t.unitDefault, data]);
  const preset = locationQuery.data?.location;
  useEffect(() => {
    if (!preset) return;
    setPlace(current => current.roomId ? current : { roomId: preset.room_id,
      containerId: preset.kind === 'container' ? preset.id : null, label: preset.path });
  }, [preset]);

  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const destination = place.containerId ? await data.getContainer(place.containerId) : place.roomId ? await data.getRoom(place.roomId) : null;
      if (!destination) throw new Error(t.failed);
      const payload = { label: label.trim() || lines[0].label,
        place: { uri: `hoard://homehoard/${place.containerId ? 'container' : 'room'}/${encodeURIComponent(destination.id)}`,
          revision: String(destination.updated_at) },
        lines: lines.map(line => ({ ...line, quantity: toAmount(line.quantity), unit: line.unit.trim() })) };
      const key = JSON.stringify(payload);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId(), time: new Date().toISOString() };
      const { id, time } = attempt.current;
      const origin = { uri: `hoard://homehoard/receiving/${id}`, revision: time };
      const response = await uiCall<HandoffResult<{ applied: QuantityLine[] }>>('receive_delivery_lines', {
        v: 1, request_id: id, flow_id: id, origin, project: { uri: 'hoard://homehoard/inventory/local', revision: '1' },
        scope: { sphere: 'home' }, payload: { ...payload, shipment: origin, received_at: time },
      });
      if (response.status !== 'done') throw new Error(t.failed);
      return response.result.locator?.split(':')[1];
    },
    onSuccess: async id => {
      await refreshFromServer().catch(() => undefined);
      void client.invalidateQueries();
      if (id) router.replace({ pathname: '/deliveries', params: { receipt: id } });
    },
  });
  const append = (choice: ItemChoice) => {
    setLines(current => [...current, { line_id: newId(), item: { uri: itemUri(choice.id), revision: String(choice.updated_at) },
      label: choice.name, quantity: '1', unit: choice.stock_unit || t.unitDefault }]);
    setSearch('');
  };
  const update = (id: string, patch: Partial<Line>) => setLines(current => current.map(line => line.line_id === id ? { ...line, ...patch } : line));
  const valid = lines.length > 0 && !!place.roomId && lines.every(line => Number.isFinite(toAmount(line.quantity)) && toAmount(line.quantity) > 0 && line.unit.trim());
  const visible = query.data?.deliveries ?? [];
  const selected = receipt ? visible[0] : undefined;
  const purchasePayments = useQuery({ queryKey: ['purchase-reconciliations', undefined, receipt], enabled: online && !!selected,
    queryFn: () => purchaseReceipts(undefined, selected?.id) });
  const paidByLine = receiptLinePayments(selected?.id ?? '', purchasePayments.data?.reconciliations ?? []);
  const restockOrder = selected?.restock_order;
  const reservation = restockOrder?.reservation;
  const nativeShipment = selected?.shipment.locator?.startsWith('receipt:')
    && /^hoard:\/\/(hermes|phileas)\/shipment\//.test(selected.shipment.uri);
  const [transportReceipt, setTransportReceipt] = useState<string>();
  const transport = useQuery({ queryKey: ['delivery-transport', selected?.id], enabled: !!nativeShipment && !!selected && transportReceipt === selected.id,
    queryFn: () => uiCall<{ transport: ReceiptTransport | null }>('home_delivery_transport', { receipt: selected?.id }) });
  const openTransport = useMutation({
    mutationFn: async (target: ReceiptTransport) => {
      const result = await openFamilyPaper(target.uri);
      if (!result.ok) throw new Error(t.openTransportError);
    },
  });
  const receiving = form && !receipt;
  const about = selected ? (
    <Block>
      <Datum label={t.received}>{formatReceiptTime(selected.received_at, language)}</Datum>
      <NavRow title={shortPlace(selected.place_name)} icon="location-outline" onPress={() => {
        const id = stockRefId(selected.place);
        router.push(selected.place.uri.includes('/container/') ? `/container/${id}` : `/room/${id}`);
      }} />
      {restockOrder ? <NavRow title={t.restockOrder} subtitle={restockOrder.label} icon="receipt-outline" onPress={() => router.navigate({ pathname: '/restock', params: { order: restockOrder.id } })} /> : null}
      {reservation ? <NavRow title={t.reservation} subtitle={reservation.label} icon="bag-handle-outline" onPress={() => router.navigate({ pathname: '/kits', params: { collection: reservation.id } })} /> : null}
      {!selected.shipment.uri.startsWith('hoard://homehoard/receiving/') ? <FamilyRef value={stockRefLink(selected.shipment)} style={styles.detail} /> : null}
      {nativeShipment ? transportReceipt !== selected.id
        ? <Button label={t.transport} variant="ghost" onPress={() => setTransportReceipt(selected.id)} />
        : transport.isPending ? <Dim>{t.transportLoading}</Dim>
        : transport.isError ? <Note error action={t.retry} onAction={() => void transport.refetch()}>{t.transportError}</Note>
        : transport.data.transport ? <>
          <NavRow title={t.openTransport} subtitle={transport.data.transport.title} icon="cube-outline" onPress={() => { if (transport.data.transport) openTransport.mutate(transport.data.transport); }} />
          {openTransport.isError && openTransport.variables?.uri === transport.data.transport.uri ? <Text style={styles.error} accessibilityRole="alert">{t.openTransportError}</Text> : null}
        </> : <Dim>{t.transportNone}</Dim>
        : null}
      <CopyFamilyLink label={t.copyReceipt} link={stockRefLink(selected.ref)} english={language === 'en'} />
    </Block>
  ) : null;
  const source = preset?.name || itemQuery.data?.name;
  return (
    <Page title={selected?.display_label || selected?.label || t.title} back={!!(receipt || item || location)} count={!receipt && source ? source : null}
      search={online && !receipt ? <View style={[styles.search, wide && { width: 320 }]}>
        <Input accessibilityLabel={t.find} placeholder={t.find} value={historyText} onChangeText={setHistoryText} style={styles.grow} />
        {historyText ? <IconButton icon="close" label={t.clear} onPress={() => { setHistoryText(''); setHistoryQuery(''); setOffset(0); }} /> : null}
      </View> : undefined}
      tools={[
        online && !receipt && { label: t.receive, icon: 'add', primary: true, onPress: () => setForm(true) },
        !!selected && { label: t.reconcile, icon: 'card-outline', onPress: () => router.push({ pathname: '/purchase-reconciliation', params: { receipt: selected.id } }) },
      ]}
      inspector={about ?? undefined}>
      {!online ? <Note>{t.offline}</Note>
        : query.isPending ? <Note>{t.loading}</Note>
        : query.isError ? <Note error action={t.retry} onAction={() => void query.refetch()}>{t.error}</Note>
        : selected ? selected.response.details.applied.map((line, index) => ({ line, index }))
          .sort((a, b) => Number(b.index === focusedLine) - Number(a.index === focusedLine)).map(({ line, index }) => {
            const id = stockRefId(line.item);
            const paid = [...(paidByLine.get(index) ?? [])].map(([currency, quantity]) => formatPurchaseMinor(quantity, currency)).join(', ');
            return <DeliveryReceiptLine key={`${selected.id}-${index}`} line={line} index={index} receipt={selected.id} name={selected.item_names[id] || id}
              effective={selected.adjustments?.[index]} focused={index === focusedLine} language={language} paid={paid} />;
          })
        : visible.length ? <>
          {visible.map((entry) => <NavRow key={entry.id} title={entry.display_label || entry.label || t.received} about={wide ? shortPlace(entry.place_name) : undefined} subtitle={formatReceiptTime(entry.received_at, language)} icon="cube-outline"
            onPress={() => router.push({ pathname: '/deliveries', params: { receipt: entry.id } })} />)}
          {offset || query.data?.has_more ? <View style={styles.pages}>
            <Button small label={t.previous} variant="ghost" disabled={!offset} onPress={() => setOffset((value) => value - pageSize)} />
            <Button small label={t.next} variant="ghost" disabled={!query.data?.has_more || historyText.trim() !== historyQuery} onPress={() => setOffset((value) => value + pageSize)} />
          </View> : null}
        </> : <EmptyState title={receipt ? t.missing : historyQuery ? t.noResults : location ? t.emptyHere : item ? t.emptyItem : t.empty} />}
      <Dialog title={t.receive} visible={receiving && online} onClose={() => { if (!save.isPending) setForm(false); }} width={560}>
        <Field label={t.package}><Input accessibilityLabel={t.package} value={label} onChangeText={setLabel} placeholder={lines[0]?.label} /></Field>
        <Field label={t.destination}><LocationPicker value={place} onChange={setPlace} language={language} /></Field>
        {lines.length ? <View>
          {lines.map((line) => (
            <View key={line.line_id} style={styles.line}>
              <Text style={styles.name} numberOfLines={2}>{line.label}</Text>
              <Input accessibilityLabel={`${t.quantity}: ${line.label}`} value={line.quantity} keyboardType="decimal-pad" style={{ width: 64, textAlign: 'center' }} onChangeText={(quantity) => update(line.line_id, { quantity })} />
              <Input accessibilityLabel={`${t.unit}: ${line.label}`} value={line.unit} style={{ width: 64 }} onChangeText={(unit) => update(line.line_id, { unit })} />
              <IconButton icon="close" label={t.remove} onPress={() => setLines((current) => current.filter((entry) => entry.line_id !== line.line_id))} />
            </View>
          ))}
        </View> : null}
        <Field label={t.contents}>
          <Input accessibilityLabel={t.search} placeholder={t.search} value={search} onChangeText={setSearch} />
          {matches.isError ? <Button small label={t.retry} variant="ghost" onPress={() => void matches.refetch()} /> : null}
          {search.trim().length > 1 ? matches.data?.matches.map((choice) => <NavRow key={choice.id} icon="add" title={choice.name} subtitle={choice.location ? shortPlace(choice.location) : undefined} onPress={() => append(choice)} />) : null}
          {search.trim().length > 1 ? <NavRow icon="add" title={newItem(search.trim())} onPress={() => {
            const name = search.trim();
            setLines((current) => [...current, { line_id: newId(), item: { uri: `hoard://homehoard/material/${encodeURIComponent(name)}`, revision: '1' }, label: name, quantity: '1', unit: t.unitDefault }]);
            setSearch('');
          }} /> : null}
        </Field>
        <Button label={save.isPending ? t.progress : t.save} disabled={!valid || save.isPending} onPress={() => save.mutate()} />
        {save.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.failed}</Text> : null}
      </Dialog>
    </Page>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1, minWidth: 0 },
  name: { flex: 1, minWidth: 0, color: colors.text, fontSize: type.f2 },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  pages: { flexDirection: 'row', gap: space(2), padding: space(3) },
});
