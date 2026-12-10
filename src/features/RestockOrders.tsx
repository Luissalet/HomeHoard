import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../db/ids';
import { useSyncStatus } from '../db/useSync';
import { colors, space } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import { flushLocal, openFamilyPaper as openFamilyReference, uiCall } from './serverApi';
import { stockRefId, type HandoffResult, type QuantityLine, type StockRef } from './stockHandoffs';

const messages = {
  es: { title: 'Seguimientos de compra', create: 'Enviar faltantes a seguimiento', selection: 'Artículos que vas a reponer',
    include: 'Incluir cantidades ya pedidas', exclude: 'Mostrar solo lo que queda por pedir',
    covered: 'Los pedidos en camino cubren los faltantes de esta lista.',
    project: 'Proyecto', choose: 'Elegir proyecto', search: 'Buscar proyecto', loading: 'Cargando…', emptyProjects: 'No hay proyectos que coincidan.',
    label: 'Nombre del pedido', currency: 'Moneda', send: 'Crear seguimiento', sending: 'Enviando…', cancel: 'Cancelar',
    retry: 'Reintentar', retrySend: 'Reintentar envío', pending: 'Pendiente de respuesta', done: 'Seguimiento creado',
    error: 'No se ha podido completar la operación.', failed: 'El envío sigue pendiente y se puede reintentar.',
    ordered: 'Pedidas', received: 'Recibidas aquí', left: 'Pendientes', receipt: 'Justificante',
    shortages: 'La selección ya no tiene faltantes.', open: 'Abrir seguimiento de compra', missing: 'Este seguimiento no está disponible.' },
  en: { title: 'Purchase tracking', create: 'Send shortages to purchase tracking', selection: 'Items to replenish',
    include: 'Include quantities already ordered', exclude: 'Show only quantities still to order',
    covered: 'Incoming orders cover the shortages on this list.',
    project: 'Project', choose: 'Choose project', search: 'Find project', loading: 'Loading…', emptyProjects: 'No matching projects.',
    label: 'Order name', currency: 'Currency', send: 'Create tracking', sending: 'Sending…', cancel: 'Cancel',
    retry: 'Retry', retrySend: 'Retry sending', pending: 'Awaiting a reply', done: 'Tracking created',
    error: 'The operation could not be completed.', failed: 'This transfer is still pending and can be retried.',
    ordered: 'Ordered', received: 'Received here', left: 'Outstanding', receipt: 'Receipt',
    shortages: 'The selected items no longer have shortages.', open: 'Open purchase tracking', missing: 'This tracking order is unavailable.' },
};

export type RestockRow = { id: string; name: string; minimum: number; available: number | null; missing: number | null;
  on_order?: number; to_order?: number | null; location: string; unit?: string };
type Project = { ref: StockRef; title: string; sphere: string };
export type RestockOrder = { id: string; label: string; response: HandoffResult<{ order_ref?: string }>;
  lines: (QuantityLine & { name: string; received_quantity: number; pending_quantity: number;
    receipts: { id: string; label: string; quantity: number }[] })[] };
export const restockOrders = (order?: string) => uiCall<{ orders: RestockOrder[] }>('home_restock_orders', order ? { order } : {});

export function formatRestockAmount(quantity: number, unit: string | undefined, language: 'es' | 'en') {
  const defaultUnit = language === 'en' ? 'unit' : 'ud';
  const label = !unit || /^(u|ud|uds|unidad|unidades|unit|units)$/i.test(unit) ? defaultUnit : unit;
  return `${quantity.toLocaleString(language, { maximumFractionDigits: 12 })} ${label}`;
}

export function RestockOrders({ rows, order, language }: { rows: RestockRow[]; order?: string; language: 'es' | 'en' }) {
  const t = messages[language];
  const router = useRouter(), client = useQueryClient();
  const [form, setForm] = useState(false);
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
    placeholderData: previous => previous });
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
  const measure = (quantity: number, unit?: string) => formatRestockAmount(quantity, unit, language);
  return <View style={styles.container}>
    {!order && shortages.length && !form ? <Button label={t.create} onPress={showForm} /> : null}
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
    </> : prior.data.orders.length ? <>
      {!order ? <Text accessibilityRole="header" style={styles.title}>{t.title}</Text> : null}
      {prior.data.orders.map(row => <View key={row.id} style={styles.card}>
        <Text style={styles.title}>{row.label}</Text>
        {row.lines.map(line => <View key={line.line_id} style={styles.container}>
          <NavRow icon="cube-outline" title={line.name} subtitle={row.response.status === 'done' ? [
            `${t.ordered} · ${measure(line.quantity, line.unit)}`, `${t.received} · ${measure(line.received_quantity, line.unit)}`,
            `${t.left} · ${measure(line.pending_quantity, line.unit)}`,
          ].join('  ·  ') : measure(line.quantity, line.unit)}
            onPress={() => router.push({ pathname: '/item/[id]', params: { id: stockRefId(line.item) } })} />
          {line.receipts.map(receipt => <NavRow key={receipt.id} icon="document-text-outline" title={`${t.receipt} · ${receipt.label}`}
            subtitle={measure(receipt.quantity, line.unit)} onPress={() => router.push({ pathname: '/deliveries', params: { receipt: receipt.id } })} />)}
        </View>)}
        {row.response.status === 'done' ? <>
          <Text style={styles.detail}>{t.done}</Text>
          <Button label={t.open} variant="ghost" onPress={() => {
            if (row.response.status !== 'done') return;
            setOpenError('');
            void openFamilyReference(row.response.result.uri, row.response.result.locator)
              .then(result => { if (!result.ok) setOpenError(row.id); }).catch(() => setOpenError(row.id));
          }} />
        </> : <>
          <Text style={styles.detail}>{row.response.status === 'pending' ? t.pending : row.response.retryable ? t.failed : t.error}</Text>
          {row.response.status === 'pending' || row.response.retryable ? <Button label={t.retrySend} variant="ghost" disabled={send.isPending}
            onPress={() => send.mutate({ request_id: row.response.request_id })} /> : null}
        </>}
        {openError === row.id ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
      </View>)}
    </> : order ? <Text style={styles.detail}>{t.missing}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  container: { gap: space(3) },
  card: { gap: space(3), borderWidth: 1, borderColor: colors.border, padding: space(3), borderRadius: space(3) },
  title: { color: colors.text, fontSize: 16, fontWeight: '700' },
  detail: { color: colors.textDim, fontSize: 14 },
  error: { color: colors.danger, fontSize: 14 },
});
