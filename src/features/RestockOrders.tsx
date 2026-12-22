import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { newId } from '../db/ids';
import { useData } from '../db/provider';
import { useSyncStatus } from '../db/useSync';
import { colors, space, type } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import { LocationPicker, type LocationValue } from './LocationPicker';
import { flushLocal, refreshFromServer, openFamilyPaper as openFamilyReference, uiCall } from './serverApi';
import { formatReceiptTime, stockRefId, type HandoffResult, type QuantityLine, type ReceiptTransport, type RestockOrderLink, type StockRef } from './stockHandoffs';

const messages = {
  es: { title: 'Seguimientos de compra', create: 'Enviar faltantes a seguimiento', selection: 'Artículos que vas a reponer',
    include: 'Incluir cantidades ya pedidas', exclude: 'Mostrar solo lo que queda por pedir',
    covered: 'Los pedidos en camino cubren los faltantes de esta lista.',
    project: 'Proyecto', choose: 'Elegir proyecto', search: 'Buscar proyecto', loading: 'Cargando…', emptyProjects: 'No hay proyectos que coincidan.',
    label: 'Nombre del pedido', currency: 'Moneda', send: 'Crear seguimiento', sending: 'Enviando…', cancel: 'Cancelar',
    retry: 'Reintentar', retrySend: 'Reintentar envío', pending: 'Pendiente de respuesta',
    all: 'Todos', outstanding: 'Por recibir', receivedOrder: 'Recibidos', unconfirmed: 'Sin seguimiento',
    complete: 'Recepción completa', partial: 'Recepción parcial', emptyOrders: 'Aún no hay seguimientos de compra.',
    emptyFilter: 'No hay pedidos en este estado.', reservation: 'Abrir reserva de origen',
    error: 'No se ha podido completar la operación.', failed: 'El envío sigue pendiente y se puede reintentar.',
    ordered: 'Pedidas', received: 'Recibidas aquí', left: 'Pendientes', receipt: 'Justificante',
    shortages: 'La selección ya no tiene faltantes.', open: 'Abrir seguimiento de compra', missing: 'Este seguimiento no está disponible.',
    toShopping: 'Añadir faltantes a la lista de la compra', sentShopping: 'En la lista de la compra' },
  en: { title: 'Purchase tracking', create: 'Send shortages to purchase tracking', selection: 'Items to replenish',
    include: 'Include quantities already ordered', exclude: 'Show only quantities still to order',
    covered: 'Incoming orders cover the shortages on this list.',
    project: 'Project', choose: 'Choose project', search: 'Find project', loading: 'Loading…', emptyProjects: 'No matching projects.',
    label: 'Order name', currency: 'Currency', send: 'Create tracking', sending: 'Sending…', cancel: 'Cancel',
    retry: 'Retry', retrySend: 'Retry sending', pending: 'Awaiting a reply',
    all: 'All', outstanding: 'To receive', receivedOrder: 'Received', unconfirmed: 'Unconfirmed',
    complete: 'Fully received', partial: 'Partially received', emptyOrders: 'There are no tracked purchases yet.',
    emptyFilter: 'There are no orders in this state.', reservation: 'Open source reservation',
    error: 'The operation could not be completed.', failed: 'This transfer is still pending and can be retried.',
    ordered: 'Ordered', received: 'Received here', left: 'Outstanding', receipt: 'Receipt',
    shortages: 'The selected items no longer have shortages.', open: 'Open purchase tracking', missing: 'This tracking order is unavailable.',
    toShopping: 'Add shortages to the shopping list', sentShopping: 'On the shopping list' },
};

export type RestockRow = { id: string; name: string; minimum: number; available: number | null; missing: number | null;
  on_order?: number; to_order?: number | null; location: string; unit?: string };
type Project = { ref: StockRef; title: string; sphere: string };
type OrderState = 'outstanding' | 'received' | 'unconfirmed';
type OrderFilter = 'all' | OrderState;
export type RestockOrder = RestockOrderLink & { response: HandoffResult<{ order_ref?: string }>; state: OrderState;
  lines: (QuantityLine & { name: string; received_quantity: number; pending_quantity: number;
    receipts: { id: string; label: string; display_label?: string; received_at?: string; quantity: number; lines?: { index: number; quantity: number }[] }[] })[];
  unfinished_receipts?: { request_id: string; place: string; receipt?: string | null; lines: { line_id: string; quantity: number }[] }[] };
export const restockOrders = (order?: string) => uiCall<{ orders: RestockOrder[] }>('home_restock_orders', order ? { order } : {});

export function formatRestockAmount(quantity: number, unit: string | undefined, language: 'es' | 'en') {
  const defaultUnit = language === 'en' ? 'unit' : 'ud';
  const label = !unit || /^(u|ud|uds|unidad|unidades|unit|units)$/i.test(unit) ? defaultUnit : unit;
  return `${quantity.toLocaleString(language, { maximumFractionDigits: 12 })} ${label}`;
}

type SourceReceipt = { id: string; received_at: string; lines: {line_id: string; name: string; quantity: number; unit: string}[]; transport?: ReceiptTransport | null };

type BatchState = 'done' | 'pending' | 'failed' | 'skipped';
type BatchResult = { items: { receipt: string; status: BatchState; result?: StockRef }[]; counts: Record<BatchState, number> };

const batchText = {
  es: { all: 'Incorporar todos los bultos registrados', save: 'Incorporar los bultos', saving: 'Incorporando bultos…',
    close: 'Cerrar', package: 'Bulto', unavailable: 'No se ha podido confirmar la recepción conjunta.',
    empty: 'No hay bultos registrados que incorporar.', retry: 'Reintentar recepción conjunta', receipt: 'Abrir justificante',
    done: 'En inventario', pending: 'Pendiente', failed: 'Pendiente de reintentar', skipped: 'Asignado a otro destino' },
  en: { all: 'Add all recorded packages', save: 'Add packages', saving: 'Adding packages…',
    close: 'Close', package: 'Package', unavailable: 'The batch receipt could not be confirmed.',
    empty: 'There are no recorded packages to add.', retry: 'Retry batch receipt', receipt: 'Open receipt',
    done: 'In inventory', pending: 'Pending', failed: 'Needs retry', skipped: 'Assigned to another destination' },
};

function packageTitle(entry: SourceReceipt, language: 'es' | 'en') {
  return [entry.transport?.title, new Date(entry.received_at).toLocaleString(language === 'en' ? 'en-GB' : 'es-ES')]
    .filter(Boolean).join(' · ');
}

async function restockPlaceRef(data: ReturnType<typeof useData>, place: LocationValue, error: string): Promise<StockRef> {
  const destination = place.containerId ? await data.getContainer(place.containerId) : place.roomId ? await data.getRoom(place.roomId) : null;
  if (!destination) throw new Error(error);
  return { uri: `hoard://homehoard/${place.containerId ? 'container' : 'room'}/${encodeURIComponent(destination.id)}`,
    revision: String(destination.updated_at) };
}

function RestockBatchReceive({ order, packages, initialPlace, language, onClose }: {
  order: RestockOrder; packages: SourceReceipt[]; initialPlace: LocationValue; language: 'es' | 'en'; onClose: () => void;
}) {
  const t = batchText[language], data = useData(), router = useRouter(), client = useQueryClient();
  const [place, setPlace] = useState(initialPlace);
  const batch = useMutation({
    mutationFn: async () => {
      await flushLocal();
      return uiCall<BatchResult>('home_receive_restock_batch', {
        order: order.id, place: await restockPlaceRef(data, place, t.unavailable),
      });
    },
    onSettled: async () => {
      void refreshFromServer().catch(() => undefined);
      void client.invalidateQueries({ queryKey: ['restock-source-receipts', order.id] });
      void client.invalidateQueries({ queryKey: ['deliveries'] });
      void client.invalidateQueries({ queryKey: ['restock'] });
      void client.invalidateQueries({ queryKey: ['stock-overview'] });
      if (order.reservation) void client.invalidateQueries({ queryKey: ['reservation-restock', order.reservation.id] });
      await client.invalidateQueries({ queryKey: ['restock-orders'] });
    },
  });
  const result = batch.data;
  const needsRetry = batch.isError || !!(result?.counts.pending || result?.counts.failed);
  return <View style={styles.container}>
    {!result || needsRetry ? <>
      <LocationPicker value={place} onChange={value => { if (!batch.isPending) setPlace(value); }} language={language} />
      <Button label={batch.isPending ? t.saving : needsRetry ? t.retry : t.save}
        disabled={!place.roomId || batch.isPending} onPress={() => batch.mutate()} />
    </> : null}
    {batch.isError ? <Text style={styles.error} accessibilityRole="alert">{t.unavailable}</Text> : null}
    {result ? result.items.length ? <>
      <Text style={styles.detail} accessibilityLiveRegion="polite">
        {(['done', 'pending', 'failed', 'skipped'] as const).filter(state => result.counts[state])
          .map(state => `${t[state]} · ${result.counts[state]}`).join(' / ')}
      </Text>
      {result.items.map((entry, index) => {
        const original = packages.find(source => source.id === entry.receipt);
        const title = original ? packageTitle(original, language) : `${t.package} ${index + 1}`;
        const receipt = entry.status === 'done' && entry.result?.uri.startsWith('hoard://homehoard/item/')
          && entry.result.locator?.startsWith('delivery:') ? entry.result.locator.split(':')[1] : undefined;
        return receipt ? <NavRow key={entry.receipt} title={title} subtitle={t.receipt} icon="document-text-outline"
          onPress={() => router.push({ pathname: '/deliveries', params: { receipt } })} />
          : <Text key={entry.receipt} style={styles.detail}>{title} · {t[entry.status]}</Text>;
      })}
    </> : <Text style={styles.detail}>{t.empty}</Text> : null}
    <Button label={t.close} variant="ghost" disabled={batch.isPending} onPress={onClose} />
  </View>;
}

const receiving = {
  es: { start: 'Recibir en el inventario', import: 'Traer bulto registrado', bring: 'Incorporar al inventario',
    chooseOther: 'Elegir otro bulto', loading: 'Buscando bultos…', empty: 'No hay bultos registrados pendientes de incorporar.',
    loadFailed: 'No se han podido consultar los bultos.', reload: 'Volver a consultar', amount: 'Cantidad recibida', all: 'Rellenar con lo pendiente',
    save: 'Registrar recepción', saving: 'Registrando recepción…', close: 'Cerrar',
    unfinished: 'Recepción pendiente', retry: 'Reintentar recepción', failed: 'No se ha podido confirmar la recepción.',
    purchase: 'El gestor de envíos todavía no ha confirmado la recepción.',
    inventory: 'La recepción del envío está registrada. Queda por incorporar al inventario.' },
  en: { start: 'Receive into inventory', import: 'Bring in a recorded package', bring: 'Add to inventory',
    chooseOther: 'Choose another package', loading: 'Finding packages…', empty: 'There are no recorded packages waiting to be added.',
    loadFailed: 'The packages could not be loaded.', reload: 'Reload packages', amount: 'Received quantity', all: 'Fill with outstanding quantities',
    save: 'Record receipt', saving: 'Recording receipt…', close: 'Close',
    unfinished: 'Unconfirmed receipt', retry: 'Retry receipt', failed: 'The receipt could not be confirmed.',
    purchase: 'The shipment tracker has yet to confirm the receipt.',
    inventory: 'The shipment receipt is recorded. Adding it to inventory is still pending.' },
};

function ReceiveRestockOrder({ order, language }: { order: RestockOrder; language: 'es' | 'en' }) {
  const t = receiving[language], data = useData(), router = useRouter(), client = useQueryClient();
  const [mode, setMode] = useState<'new' | 'existing' | null>(null);
  const [receipt, setReceipt] = useState<SourceReceipt>();
  const [batchPackages, setBatchPackages] = useState<SourceReceipt[]>();
  const source = useQuery({ queryKey: ['restock-source-receipts', order.id], enabled: mode === 'existing',
    queryFn: () => uiCall<{ receipts: SourceReceipt[] }>('home_restock_source_receipts', { order: order.id }) });
  const [place, setPlace] = useState<LocationValue>(() => {
    const destination = order.reservation?.destination;
    return { roomId: destination?.room_id ?? null, containerId: destination?.container_id ?? null,
      label: destination?.label ?? '' };
  });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const lines = order.lines.map(line => ({ line_id: line.line_id, quantity: Number((amounts[line.line_id] ?? '').trim().replace(',', '.')) }));
  const entered = lines.filter(line => Number.isFinite(line.quantity) && line.quantity > 0);
  const invalid = lines.some(line => !Number.isFinite(line.quantity) || line.quantity < 0);
  const save = useMutation({
    mutationFn: async (retry?: string) => {
      if (retry) return uiCall<HandoffResult<{ applied: QuantityLine[] }>>('home_receive_restock_order', { request_id: retry });
      await flushLocal();
      const request = { order: order.id, ...(receipt ? { receipt: receipt.id } : { lines: entered }),
        place: await restockPlaceRef(data, place, t.failed) };
      const key = JSON.stringify(request);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      return uiCall<HandoffResult<{ applied: QuantityLine[] }>>('home_receive_restock_order', {
        ...request, request_id: attempt.current.id,
      });
    },
    onSettled: async response => {
      if (response?.status === 'done') {
        setMode(null);
        setReceipt(undefined);
        setAmounts({});
        void client.invalidateQueries({ queryKey: ['restock-source-receipts', order.id] });
        attempt.current = null;
        void refreshFromServer().catch(() => undefined);
        const receipt = response.result.locator?.split(':')[1];
        if (receipt) router.push({ pathname: '/deliveries', params: { receipt } });
        void client.invalidateQueries({ queryKey: ['deliveries'] });
        void client.invalidateQueries({ queryKey: ['restock'] });
        void client.invalidateQueries({ queryKey: ['stock-overview'] });
        if (order.reservation) void client.invalidateQueries({ queryKey: ['reservation-restock', order.reservation.id] });
      }
      await client.invalidateQueries({ queryKey: ['restock-orders'] });
    },
  });
  const unfinished = order.unfinished_receipts ?? [];
  const resumable = unfinished.some(receipt => receipt.request_id === attempt.current?.id);
  const problem = save.data?.status === 'failed' ? save.data.code : undefined;
  const message = problem === 'inventory_receipt_unconfirmed' ? t.inventory
    : problem === 'purchase_receipt_unconfirmed' ? t.purchase : t.failed;
  const packages = source.data?.receipts.filter(entry => !unfinished.some(saved => saved.receipt === entry.id)) ?? [];
  const reset = (next: typeof mode) => {
    setMode(next);
    setReceipt(undefined);
    setAmounts({});
    attempt.current = null;
    save.reset();
  };
  if (batchPackages) return <RestockBatchReceive order={order} packages={batchPackages} initialPlace={place}
    language={language} onClose={() => setBatchPackages(undefined)} />;
  const packageLines = (entry: SourceReceipt) => entry.lines
    .map(line => `${line.name} · ${formatRestockAmount(line.quantity, line.unit, language)}`).join(' / ');
  return <View style={styles.container}>
    {unfinished.map(receipt => <View key={receipt.request_id} style={styles.container}>
      <Text style={styles.detail}>{t.unfinished} · {receipt.place}</Text>
      {receipt.lines.map(line => {
        const original = order.lines.find(candidate => candidate.line_id === line.line_id);
        return <Text key={line.line_id} style={styles.detail}>
          {original?.name ?? line.line_id} · {formatRestockAmount(line.quantity, original?.unit, language)}
        </Text>;
      })}
      <Button label={save.isPending && save.variables === receipt.request_id ? t.saving : t.retry} variant="ghost"
        disabled={save.isPending} onPress={() => save.mutate(receipt.request_id)} />
    </View>)}
    {mode === 'new' ? <>
      {order.lines.some(line => line.pending_quantity > 0) ? <Button label={t.all} variant="ghost" disabled={save.isPending}
        onPress={() => setAmounts(Object.fromEntries(order.lines.map(line => [line.line_id, line.pending_quantity ? String(line.pending_quantity) : ''])))} /> : null}
      {order.lines.map(line => <View key={line.line_id} style={styles.container}>
        <Text style={styles.detail}>{line.name} · {line.unit}</Text>
        <Input accessibilityLabel={`${t.amount} · ${line.name}`} placeholder={t.amount} keyboardType="decimal-pad"
          value={amounts[line.line_id] ?? ''} editable={!save.isPending}
          onChangeText={value => setAmounts(current => ({ ...current, [line.line_id]: value }))} />
      </View>)}
    </> : null}
    {mode === 'existing' ? receipt ? <>
      <Text style={styles.detail}>{packageTitle(receipt, language)} · {packageLines(receipt)}</Text>
      <Button label={t.chooseOther} variant="ghost" disabled={save.isPending} onPress={() => setReceipt(undefined)} />
    </> : source.isPending ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.loading}</Text> : source.isError ? <>
      <Text accessibilityRole="alert" style={styles.error}>{t.loadFailed}</Text>
      <Button label={t.reload} variant="ghost" onPress={() => void source.refetch()} />
    </> : packages.length ? <>
      {packages.length > 1 ? <Button label={batchText[language].all} disabled={save.isPending} onPress={() => setBatchPackages(packages)} /> : null}
      {packages.map(entry => <NavRow key={entry.id} icon="cube-outline" title={packageTitle(entry, language)}
        subtitle={packageLines(entry)} onPress={() => setReceipt(entry)} />)}
    </> : <Text style={styles.detail}>{t.empty}</Text> : null}
    {mode === 'new' || receipt ? <>
      <LocationPicker value={place} onChange={value => { if (!save.isPending) setPlace(value); }} language={language} />
      <Button label={save.isPending && !save.variables ? t.saving : receipt ? t.bring : t.save}
        disabled={(!receipt && (invalid || !entered.length)) || !place.roomId || save.isPending || resumable}
        onPress={() => save.mutate(undefined)} />
    </> : null}
    {mode ? <Button label={t.close} variant="ghost" disabled={save.isPending} onPress={() => reset(null)} /> : <>
      <Button label={t.start} disabled={save.isPending} onPress={() => reset('new')} />
      <Button label={t.import} variant="ghost" disabled={save.isPending} onPress={() => reset('existing')} />
    </>}
    {save.isError || problem ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
  </View>;
}

export function RestockOrders({ rows, order, language }: { rows: RestockRow[]; order?: string; language: 'es' | 'en' }) {
  const t = messages[language];
  const router = useRouter(), client = useQueryClient();
  const [form, setForm] = useState(false);
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [includeCovered, setIncludeCovered] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [project, setProject] = useState<Project>();
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [label, setLabel] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [openError, setOpenError] = useState('');
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const version = useSyncStatus().version;
  const prior = useQuery({ queryKey: ['restock-orders', order, version], queryFn: () => restockOrders(order),
    placeholderData: (previous, query) => query?.queryKey[1] === order ? previous : undefined });
  const projects = useQuery({ queryKey: ['restock-projects', search], enabled: form && !project,
    queryFn: () => uiCall<{ choices: Project[] }>('home_purchase_choices', { kind: 'project', query: search }) });
  const send = useMutation({
    mutationFn: async (request: Record<string, unknown>) => {
      await flushLocal();
      return uiCall<HandoffResult<{ order_ref?: string }>>('home_track_restock', request);
    },
    onSuccess: response => {
      if (response.status !== 'failed' || response.retryable) setForm(false);
      void client.invalidateQueries({ queryKey: ['restock-orders'] });
      void client.invalidateQueries({ queryKey: ['restock'] });
      void client.invalidateQueries({ queryKey: ['stock-overview'] });
    },
  });
  const shopping = useMutation({
    mutationFn: async (items: string[]) => {
      await flushLocal();
      return uiCall<{ status: string; code?: string; lines: { item: string; name: string; status: string; ref?: StockRef | null }[] }>(
        'home_restock_to_shopping', { items });
    },
  });
  const shortages = rows.filter(row => (row.missing ?? 0) > 0);
  const uncovered = shortages.filter(row => (row.to_order ?? row.missing ?? 0) > 0);
  const eligible = includeCovered ? shortages : uncovered;
  const showForm = () => {
    setIncludeCovered(false);
    setSelection(uncovered.map(row => row.id));
    setLabel('');
    attempt.current = null;
    setForm(true);
    send.reset();
  };
  const create = () => {
    if (!project) return;
    const request = { items: selection, order_ref: label.trim(), currency: currency.trim(), uncovered_only: !includeCovered,
      project: project.ref, scope: { sphere: project.sphere, project: stockRefId(project.ref) } };
    const key = JSON.stringify(request);
    if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
    send.mutate({ ...request, request_id: attempt.current.id });
  };
  const openReference = (rowId: string, ref: StockRef) => {
    setOpenError('');
    void openFamilyReference(ref.uri, ref.locator)
      .then(result => { if (!result.ok) setOpenError(rowId); }).catch(() => setOpenError(rowId));
  };
  const measure = (quantity: number, unit?: string) => formatRestockAmount(quantity, unit, language);
  const orders = prior.data?.orders ?? [];
  const visible = order || orderFilter === 'all' ? orders : orders.filter(row => row.state === orderFilter);
  const filters: { value: OrderFilter; label: string }[] = [
    { value: 'all', label: t.all },
    { value: 'outstanding', label: t.outstanding },
    { value: 'received', label: t.receivedOrder },
    { value: 'unconfirmed', label: t.unconfirmed },
  ];
  return <View style={styles.container}>
    {!order && shortages.length && !form ? <Button label={t.create} onPress={showForm} /> : null}
    {!order && shortages.length && !form ? <Button label={shopping.isPending ? t.sending : t.toShopping} variant="ghost"
      disabled={shopping.isPending} onPress={() => shopping.mutate(shortages.map(row => row.id))} /> : null}
    {shopping.data?.status === 'done' ? shopping.data.lines.map(line => line.ref
      ? <NavRow key={line.item} icon="cart-outline" title={line.name} subtitle={t.sentShopping}
        onPress={() => openReference('shopping', line.ref as StockRef)} /> : null) : null}
    {shopping.isError || (shopping.data?.status === 'failed' && shopping.data.code !== 'no_shortages') || openError === 'shopping'
      ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
    {form ? <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>{t.selection}</Text>
      {eligible.length ? null : <Text style={styles.detail}>{t.covered}</Text>}
      {shortages.some(row => row.on_order) ? <Button label={includeCovered ? t.exclude : t.include} variant="ghost" disabled={send.isPending}
        onPress={() => {
          setIncludeCovered(!includeCovered);
          setSelection((includeCovered ? uncovered : shortages).map(row => row.id));
        }} /> : null}
      {eligible.map(row => {
        const picked = selection.includes(row.id);
        return <Button key={row.id} label={`${picked ? '✓ ' : ''}${row.name} · ${measure((includeCovered ? row.missing : row.to_order ?? row.missing) ?? 0, row.unit)}`} variant={picked ? 'primary' : 'ghost'}
          disabled={send.isPending} onPress={() => setSelection(current => picked ? current.filter(id => id !== row.id) : [...current, row.id])} />;
      })}
      <Text style={styles.detail}>{t.project}</Text>
      {project ? <NavRow icon="folder-outline" title={project.title} onPress={() => { if (!send.isPending) setProject(undefined); }} /> : <>
        <Input accessibilityLabel={t.search} placeholder={t.search} value={filter} onChangeText={setFilter} onSubmitEditing={() => setSearch(filter.trim())} />
        <Button label={t.search} variant="ghost" onPress={() => setSearch(filter.trim())} />
        {projects.isPending ? <Text style={styles.detail}>{t.loading}</Text> : projects.isError ? <>
          <Text style={styles.error}>{t.error}</Text><Button label={t.retry} variant="ghost" onPress={() => void projects.refetch()} />
        </> : projects.data?.choices.length ? projects.data.choices.map(choice => <NavRow key={choice.ref.uri} title={choice.title}
          icon="folder-outline" onPress={() => setProject(choice)} />) : <Text style={styles.detail}>{t.emptyProjects}</Text>}
      </>}
      <Input accessibilityLabel={t.label} placeholder={t.label} value={label} onChangeText={setLabel} editable={!send.isPending} />
      <Text style={styles.detail}>{t.currency}</Text>
      <Input accessibilityLabel={t.currency} value={currency} onChangeText={setCurrency} autoCapitalize="characters" editable={!send.isPending} />
      <Button label={send.isPending ? t.sending : t.send} disabled={!selection.length || !project || !label.trim() || !currency.trim() || send.isPending}
        onPress={create} />
      <Button label={t.cancel} variant="ghost" disabled={send.isPending} onPress={() => setForm(false)} />
      {send.data?.status === 'failed' && send.data.code === 'no_shortages' ? <Text accessibilityRole="alert" style={styles.error}>{t.shortages}</Text> : null}
    </View> : null}
    {send.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
    {prior.isPending ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.loading}</Text> : prior.isError ? <>
      <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text>
      <Button label={t.retry} variant="ghost" onPress={() => void prior.refetch()} />
    </> : orders.length ? <>
      {!order ? <>
        <Text accessibilityRole="header" style={styles.title}>{t.title}</Text>
        <View style={styles.filters}>
          {filters.map(({ value, label }) => {
            const active = orderFilter === value;
            const count = value === 'all' ? orders.length : orders.filter(row => row.state === value).length;
            return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }}
              onPress={() => setOrderFilter(value)} style={[styles.filter, active && styles.activeFilter]}>
              <Text style={active ? styles.activeFilterText : styles.detail}>{label} · {count}</Text>
            </Pressable>;
          })}
        </View>
        {!visible.length ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.emptyFilter}</Text> : null}
      </> : null}
      {visible.map(row => {
        const reservation = row.reservation;
        return <View key={row.id} style={styles.card}>
          <Text style={styles.title}>{row.label}</Text>
          {reservation ? <NavRow icon="bag-handle-outline" title={t.reservation} subtitle={reservation.label}
            onPress={() => router.navigate({ pathname: '/kits', params: { collection: reservation.id } })} /> : null}
          {row.response.status === 'done' ? <>
            <Text style={styles.detail}>{row.state === 'received' ? t.complete
              : !row.lines.some(line => line.pending_quantity > 0) ? t.pending
              : row.lines.some(line => line.received_quantity > 0) ? t.partial : t.outstanding}</Text>
            <ReceiveRestockOrder order={row} language={language} />
          </> : null}
          {row.lines.map(line => <View key={line.line_id} style={styles.container}>
            <NavRow icon="cube-outline" title={line.name} subtitle={row.response.status === 'done' ? [
              `${t.ordered} · ${measure(line.quantity, line.unit)}`, `${t.received} · ${measure(line.received_quantity, line.unit)}`,
              `${t.left} · ${measure(line.pending_quantity, line.unit)}`,
            ].join('  ·  ') : measure(line.quantity, line.unit)}
              onPress={() => line.item.uri.startsWith('hoard://homehoard/item/')
                ? router.push({ pathname: '/item/[id]', params: { id: stockRefId(line.item) } })
                : openReference(row.id, line.item)} />
            {line.receipts.flatMap(receipt => (receipt.lines ?? [{ index: undefined, quantity: receipt.quantity }]).map(entry =>
              <NavRow key={`${receipt.id}:${entry.index ?? ''}`} icon="document-text-outline" title={`${t.receipt} · ${receipt.display_label || receipt.label}`}
                subtitle={[measure(entry.quantity, line.unit), receipt.received_at && formatReceiptTime(receipt.received_at, language)]
                  .filter(Boolean).join(' · ')} onPress={() => router.push({ pathname: '/deliveries',
                  params: { receipt: receipt.id, ...(entry.index == null ? {} : { line: String(entry.index) }) } })} />))}
          </View>)}
          {row.response.status === 'done' ? <>
            <Button label={t.open} variant="ghost" onPress={() => {
              if (row.response.status === 'done') openReference(row.id, row.response.result);
            }} />
          </> : <>
            <Text style={styles.detail}>{row.response.status === 'pending' ? t.pending : row.response.retryable ? t.failed : t.error}</Text>
            {row.response.status === 'pending' || row.response.retryable ? <Button label={t.retrySend} variant="ghost" disabled={send.isPending}
              onPress={() => send.mutate({ request_id: row.response.request_id })} /> : null}
          </>}
          {openError === row.id ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
        </View>;
      })}
    </> : <Text style={styles.detail}>{order ? t.missing : t.emptyOrders}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  container: { gap: space(3) },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  filter: { borderWidth: 1, borderColor: colors.border, paddingHorizontal: space(3), borderRadius: space(3),
    minHeight: 44, justifyContent: 'center' },
  activeFilter: { borderColor: colors.accent },
  activeFilterText: { color: colors.accent, fontSize: type.f2, fontWeight: '600' },
  card: { gap: space(3), borderWidth: 1, borderColor: colors.border, padding: space(3), borderRadius: space(3) },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
