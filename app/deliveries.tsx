import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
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
import { colors, fonts, space } from '../src/theme';
import { Button, Input, NavRow } from '../src/ui/components';

const text = {
  es: { title: 'Recepciones', receive: 'Recibir bulto', back: 'Volver', search: 'Buscar en el inventario', package: 'Nombre del bulto',
    quantity: 'Cantidad recibida', unit: 'Unidad', remove: 'Quitar línea', save: 'Registrar recepción', progress: 'Registrando…',
    empty: 'Aún no hay recepciones.', missing: 'No se encuentra el justificante.', loading: 'Cargando recepciones…',
    error: 'No se ha podido cargar la recepción.', failed: 'No se ha podido registrar la recepción.', retry: 'Reintentar',
    offline: 'Abre HomeHoard en el ordenador para ver y registrar recepciones.', noMatches: 'No hay objetos con ese nombre.',
    reconcile: 'Conciliar bulto', copyReceipt: 'Copiar enlace del justificante', restockOrder: 'Abrir pedido de reposición', reservation: 'Abrir reserva de origen',
    transport: 'Consultar transporte', transportLoading: 'Consultando transporte…', transportNone: 'El bulto no tiene transporte vinculado.',
    transportError: 'No se ha podido consultar el transporte.', openTransport: 'Abrir transporte', openTransportError: 'No se ha podido abrir el transporte.',
    received: 'Recibido', history: 'Recepciones recientes', find: 'Buscar por bulto, pedido, objeto o destino',
    clear: 'Limpiar búsqueda', noResults: 'No hay recepciones que coincidan.', next: 'Siguientes', previous: 'Anteriores', emptyHere: 'Aún no hay recepciones en esta ubicación.',
    emptyItem: 'Aún no hay recepciones para este objeto.', addNew: 'Añadir un objeto nuevo', newName: 'Nombre del objeto', unitDefault: 'ud' },
  en: { title: 'Deliveries', receive: 'Receive package', back: 'Back', search: 'Search inventory', package: 'Package name',
    quantity: 'Quantity received', unit: 'Unit', remove: 'Remove line', save: 'Record delivery', progress: 'Recording…',
    empty: 'There are no deliveries yet.', missing: 'The receipt could not be found.', loading: 'Loading deliveries…',
    error: 'Could not load the delivery.', failed: 'Could not record the delivery.', retry: 'Retry',
    offline: 'Open HomeHoard on the computer to see and record deliveries.', noMatches: 'There are no items with that name.',
    reconcile: 'Reconcile delivery', copyReceipt: 'Copy receipt link', restockOrder: 'Open replenishment order', reservation: 'Open source reservation',
    transport: 'Look up carrier shipment', transportLoading: 'Looking up carrier shipment…', transportNone: 'This receipt has no carrier shipment linked.',
    transportError: 'Could not look up the carrier shipment.', openTransport: 'Open carrier shipment', openTransportError: 'Could not open the carrier shipment.',
    received: 'Received', history: 'Recent deliveries', find: 'Search by package, order, item or location',
    clear: 'Clear search', noResults: 'No matching deliveries.', next: 'Next', previous: 'Previous', emptyHere: 'No deliveries have been received here yet.',
    emptyItem: 'This item has no deliveries yet.', addNew: 'Add a new item', newName: 'Item name', unitDefault: 'unit' },
};

type Line = Omit<QuantityLine, 'quantity'> & { quantity: string; label: string };
type ItemChoice = { id: string; name: string; updated_at: number; location?: string; stock_unit?: string };
const toAmount = (value: string) => Number(value.replace(',', '.'));

export default function DeliveriesScreen() {
  const { item, receipt, receive, location, line } = useLocalSearchParams<{ item?: string; receipt?: string; receive?: string; location?: string; line?: string }>();
  const focusedLine = receiptLineIndex(line);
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
  const [newName, setNewName] = useState<string | null>(null);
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
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Button label={t.back} variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
      <Text accessibilityRole="header" style={styles.heading}>{selected?.display_label || selected?.label || t.title}</Text>
      {!receipt && (preset || itemQuery.data) ? <Text style={styles.name}>{preset?.name || itemQuery.data?.name}</Text> : null}
      {!online ? <Text style={styles.detail}>{t.offline}</Text> : <>
        {!receipt && !form ? <>
          <Button label={t.receive} onPress={() => setForm(true)} />
          <Input accessibilityLabel={t.find} placeholder={t.find} value={historyText} onChangeText={setHistoryText} />
          {historyText ? <Button label={t.clear} variant="ghost" onPress={() => {
            setHistoryText(''); setHistoryQuery(''); setOffset(0);
          }} /> : null}
        </> : null}
        {!receipt && form ? <View style={styles.panel}>
          <Text style={styles.name}>{t.receive}</Text>
          <Input accessibilityLabel={t.package} placeholder={t.package} value={label} onChangeText={setLabel} />
          <LocationPicker value={place} onChange={setPlace} language={language} />
          {lines.map(line => <View key={line.line_id} style={styles.line}>
            <Text style={styles.name}>{line.label}</Text>
            <View style={styles.fields}>
              <View style={styles.field}>
                <Text style={styles.detail}>{t.quantity}</Text>
                <Input accessibilityLabel={t.quantity} value={line.quantity} keyboardType="decimal-pad" onChangeText={quantity => update(line.line_id, { quantity })} />
              </View>
              <View style={styles.field}>
                <Text style={styles.detail}>{t.unit}</Text>
                <Input accessibilityLabel={t.unit} value={line.unit} onChangeText={unit => update(line.line_id, { unit })} />
              </View>
            </View>
            <Button label={t.remove} variant="ghost" onPress={() => setLines(current => current.filter(entry => entry.line_id !== line.line_id))} />
          </View>)}
          <Input accessibilityLabel={t.search} placeholder={t.search} value={search} onChangeText={setSearch} />
          {matches.isFetching ? <Text style={styles.detail}>{t.loading}</Text> : null}
          {matches.isError ? <Button label={t.retry} variant="ghost" onPress={() => void matches.refetch()} /> : null}
          {search.trim().length > 1 && matches.isSuccess && !matches.data.matches.length ? <Text style={styles.detail}>{t.noMatches}</Text> : null}
          {search.trim().length > 1 ? matches.data?.matches.map(choice => <NavRow key={choice.id} icon="cube-outline" title={choice.name} subtitle={choice.location} onPress={() => append(choice)} />) : null}
          {newName === null ? <Button label={t.addNew} variant="ghost" onPress={() => setNewName(search)} /> : <>
            <Input accessibilityLabel={t.newName} placeholder={t.newName} value={newName} onChangeText={setNewName} />
            <Button label={t.addNew} disabled={!newName.trim()} variant="ghost" onPress={() => {
              const name = newName.trim();
              setLines(current => [...current, { line_id: newId(), item: { uri: `hoard://homehoard/material/${encodeURIComponent(name)}`, revision: '1' },
                label: name, quantity: '1', unit: t.unitDefault }]);
              setNewName(null);
              setSearch('');
            }} />
          </>}
          <Button label={save.isPending ? t.progress : t.save} disabled={!valid || save.isPending} onPress={() => save.mutate()} />
          {save.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.failed}</Text> : null}
        </View> : null}
        {query.isPending ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.loading}</Text> : query.isError ? <>
          <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void query.refetch()} />
        </> : selected ? <View style={styles.panel}>
          <Text style={styles.detail}>{t.received} · {formatReceiptTime(selected.received_at, language)}</Text>
          <CopyFamilyLink label={t.copyReceipt} link={stockRefLink(selected.ref)} english={language === 'en'} />
          <NavRow title={selected.place_name} icon="location-outline" onPress={() => {
            const id = stockRefId(selected.place);
            router.push(selected.place.uri.includes('/container/') ? `/container/${id}` : `/room/${id}`);
          }} />
          {!selected.shipment.uri.startsWith('hoard://homehoard/receiving/') ? <FamilyRef value={stockRefLink(selected.shipment)} style={styles.detail} /> : null}
          {nativeShipment ? transportReceipt !== selected.id
            ? <Button label={t.transport} variant="ghost" onPress={() => setTransportReceipt(selected.id)} />
            : transport.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.transportLoading}</Text>
            : transport.isError ? <>
              <Text style={styles.error} accessibilityRole="alert">{t.transportError}</Text>
              <Button label={t.retry} variant="ghost" onPress={() => void transport.refetch()} />
            </> : transport.data.transport ? <>
              <NavRow title={t.openTransport} subtitle={transport.data.transport.title} icon="cube-outline"
                onPress={() => { if (transport.data.transport) openTransport.mutate(transport.data.transport); }} />
              {openTransport.isError && openTransport.variables?.uri === transport.data.transport.uri
                ? <Text style={styles.error} accessibilityRole="alert">{t.openTransportError}</Text> : null}
            </> : <Text style={styles.detail}>{t.transportNone}</Text>
            : null}
          {restockOrder ? <NavRow title={t.restockOrder} subtitle={restockOrder.label} icon="receipt-outline"
            onPress={() => router.navigate({ pathname: '/restock', params: { order: restockOrder.id } })} /> : null}
          {reservation ? <NavRow title={t.reservation} subtitle={reservation.label} icon="bag-handle-outline"
            onPress={() => router.navigate({ pathname: '/kits', params: { collection: reservation.id } })} /> : null}
          <Button label={t.reconcile} variant="ghost" onPress={() => router.push({ pathname: '/purchase-reconciliation', params: { receipt: selected.id } })} />
          {selected.response.details.applied.map((line, index) => ({ line, index }))
            .sort((a, b) => Number(b.index === focusedLine) - Number(a.index === focusedLine)).map(({ line, index }) => {
              const id = stockRefId(line.item);
              const paid = [...(paidByLine.get(index) ?? [])].map(([currency, quantity]) => formatPurchaseMinor(quantity, currency)).join(' / ');
              return <DeliveryReceiptLine key={`${selected.id}-${index}`} line={line} index={index} receipt={selected.id}
                name={selected.item_names[id] || id} effective={selected.adjustments?.[index]} focused={index === focusedLine}
                language={language} paid={paid} />;
            })}
        </View> : visible.length ? <>
          <Text style={styles.name}>{t.history}</Text>
          {visible.map(entry => <NavRow key={entry.id} title={entry.display_label || entry.label || t.received}
            subtitle={`${entry.place_name} · ${formatReceiptTime(entry.received_at, language)}`} icon="cube-outline"
            onPress={() => router.push({ pathname: '/deliveries', params: { receipt: entry.id } })} />)}
          {offset || query.data?.has_more ? <View style={styles.fields}>
            <View style={styles.field}><Button label={t.previous} variant="ghost" disabled={!offset} onPress={() => setOffset(value => value - pageSize)} /></View>
            <View style={styles.field}><Button label={t.next} variant="ghost" disabled={!query.data?.has_more || historyText.trim() !== historyQuery} onPress={() => setOffset(value => value + pageSize)} /></View>
          </View> : null}
        </> : <Text style={styles.detail}>{receipt ? t.missing : historyQuery ? t.noResults : location ? t.emptyHere : item ? t.emptyItem : t.empty}</Text>}
      </>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  heading: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  detail: { color: colors.textDim, fontSize: 14 },
  error: { color: colors.danger, fontSize: 14 },
  panel: { gap: space(3) },
  line: { gap: space(2), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: space(3) },
  fields: { flexDirection: 'row', gap: space(2) },
  field: { flex: 1, minWidth: 0, gap: space(1) },
});
