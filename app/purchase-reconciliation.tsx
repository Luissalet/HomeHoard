import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { itemUri, isFamilyRef } from '../src/features/familyUri';
import { flushLocal, openFamilyPaper as openFamilyReference, uiCall } from '../src/features/serverApi';
import { purchaseReceipts, stockDeliveries, stockRefId, type HandoffResult, type PurchaseResult, type StockRef } from '../src/features/stockHandoffs';
import { colors, fonts, space } from '../src/theme';
import { Button, Input, NavRow } from '../src/ui/components';

const text = {
  es: { title: 'Conciliar compra', back: 'Volver', project: 'Elegir proyecto', movement: 'Elegir movimiento',
    filter: 'Buscar por nombre o concepto', loading: 'Cargando…', noChoices: 'No hay resultados.', open: 'Abrir movimiento confirmado',
    retry: 'Reintentar', error: 'No se ha podido cargar la información.', offline: 'Abre HomeHoard en el ordenador para conciliar la compra.',
    send: 'Conciliar con el movimiento', sending: 'Enviando…', history: 'Compras conciliadas', matched: 'Conciliado', remaining: 'Pendiente',
    paid: 'Importe pagado en unidades menores', paidHint: 'Equivale a', amount: 'Cantidad recibida', unit: 'Unidad', empty: 'Aún no hay compras conciliadas para este objeto.',
    optionalDoc: 'Añadir documento', doc: 'Dirección del documento', revision: 'Revisión del documento',
    failed: 'No se ha podido conciliar la compra. Puedes volver a intentarlo.', pending: 'La conciliación sigue pendiente. Vuelve a consultar enviando la misma solicitud.',
    unsupported: 'El destino aún no ofrece la operación de conciliación.', missing: 'No se encuentra la ficha de inventario.' },
  en: { title: 'Reconcile purchase', back: 'Back', project: 'Choose project', movement: 'Choose transaction',
    filter: 'Search by name or description', loading: 'Loading…', noChoices: 'No results.', open: 'Open confirmed transaction',
    retry: 'Retry', error: 'Could not load the information.', offline: 'Open HomeHoard on the computer to reconcile the purchase.',
    send: 'Reconcile against transaction', sending: 'Sending…', history: 'Purchase reconciliations', matched: 'Matched', remaining: 'Remaining',
    paid: 'Amount paid in minor units', paidHint: 'Equals', amount: 'Quantity received', unit: 'Unit', empty: 'This item has no reconciled purchases yet.',
    optionalDoc: 'Add document', doc: 'Document address', revision: 'Document revision',
    failed: 'Could not reconcile the purchase. You can try again.', pending: 'Reconciliation is pending. Check again by sending the same request.',
    unsupported: 'The destination does not offer reconciliation yet.', missing: 'The stock item could not be found.' },
};

type ChoiceKind = 'project' | 'movement';
type Choice = { ref: StockRef; title: string; sphere?: string; currency?: string; date?: string; account?: string; total_cents?: number };
const money = (currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency });
const currencyScale = (currency: string) => 10 ** (money(currency).resolvedOptions().maximumFractionDigits ?? 2);
const minorLabel = (amount: number, currency: string) => money(currency).format(amount / currencyScale(currency));

export default function PurchaseReconciliationScreen() {
  const { item, receipt } = useLocalSearchParams<{ item?: string; receipt?: string }>();
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
  const t = text[english ? 'en' : 'es'];
  const router = useRouter(), client = useQueryClient(), data = useData();
  const online = useSyncStatus().mode === 'online';
  const [kind, setKind] = useState<ChoiceKind | null>(null);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [project, setProject] = useState<Choice>();
  const [movement, setMovement] = useState<Choice>();
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState(english ? 'unit' : 'ud');
  const [paid, setPaid] = useState('');
  const [withDoc, setWithDoc] = useState(false);
  const [doc, setDoc] = useState('');
  const [revision, setRevision] = useState('');
  const [openError, setOpenError] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const stock = useQuery({ queryKey: ['purchase-source', item], enabled: !!item, queryFn: () => item ? data.getItem(item) : null });
  const prior = useQuery({ queryKey: ['purchase-reconciliations', item], enabled: online && !!item, queryFn: () => purchaseReceipts(item!) });
  const delivery = useQuery({ queryKey: ['purchase-delivery', receipt, item], enabled: online && !!receipt && !!item,
    queryFn: () => stockDeliveries({ receipt, item }) });
  const choices = useQuery({ queryKey: ['purchase-choices', kind, appliedSearch], enabled: online && !!kind,
    queryFn: () => uiCall<{ choices: Choice[] }>('home_purchase_choices', { kind, query: appliedSearch }) });
  const deliveredLine = delivery.data?.deliveries[0]?.response.details.applied.find(line => stockRefId(line.item) === item);
  useEffect(() => {
    if (deliveredLine) { setQuantity(String(deliveredLine.quantity)); setUnit(deliveredLine.unit); }
    else if (stock.data?.stock_unit) setUnit(stock.data.stock_unit);
  }, [deliveredLine, stock.data?.stock_unit]);

  const send = useMutation({
    mutationFn: async () => {
      if (!stock.data || !project || !movement) return;
      await flushLocal();
      const origin: StockRef = { uri: itemUri(stock.data.id), revision: String(stock.data.updated_at),
        ...(receipt ? { locator: `delivery:${receipt}` } : {}) };
      const fields = { movement: movement.ref, currency: movement.currency, received: Number(quantity.replace(',', '.')),
        unit: unit.trim(), paid_minor: Number(paid), document: withDoc && doc.trim() ? { uri: doc.trim(), revision: revision.trim() } : undefined };
      const key = JSON.stringify([origin, project.ref, fields]);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      const id = attempt.current.id;
      return uiCall<HandoffResult<PurchaseResult>>('home_reconcile_purchase', { v: 1, request_id: id, flow_id: id, origin,
        scope: { sphere: project.sphere, project: stockRefId(project.ref) }, project: project.ref,
        payload: { movement: fields.movement, currency: fields.currency, document: fields.document,
          lines: [{ line_id: deliveredLine?.line_id ?? stock.data.id, item: deliveredLine?.item ?? origin,
            received: fields.received, unit: fields.unit, paid_minor: fields.paid_minor }] } });
    },
    onSuccess: result => {
      if (result?.status === 'done') void client.invalidateQueries({ queryKey: ['purchase-reconciliations', item] });
    },
  });
  const select = (choice: Choice) => {
    if (kind === 'project') setProject(choice);
    else {
      setMovement(choice);
      const minor = choice.currency && choice.total_cents !== undefined ? choice.total_cents * currencyScale(choice.currency) / 100 : null;
      setPaid(minor !== null && Number.isSafeInteger(minor) ? String(minor) : '');
    }
    setKind(null);
    send.reset();
  };
  const showPicker = (picker: ChoiceKind) => { setKind(picker); setSearch(''); setAppliedSearch(''); };
  const amount = Number(quantity.replace(',', '.'));
  const valid = !!project?.sphere && !!movement?.currency && Number.isFinite(amount) && amount > 0 && !!unit.trim() &&
    /^\d+$/.test(paid) && Number.isSafeInteger(Number(paid)) && Number(paid) > 0 &&
    (!withDoc || !doc.trim() || (isFamilyRef(doc.trim()) && !!revision.trim()));
  const status = send.data?.status;
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Button label={t.back} variant="ghost" onPress={() => kind ? setKind(null) : router.canGoBack() ? router.back() : router.replace('/')} />
    <Text accessibilityRole="header" style={styles.heading}>{kind === 'project' ? t.project : kind === 'movement' ? t.movement : t.title}</Text>
    {!online ? <Text style={styles.detail}>{t.offline}</Text> : kind ? <>
      <Input accessibilityLabel={t.filter} placeholder={t.filter} value={search} onChangeText={setSearch} onSubmitEditing={() => setAppliedSearch(search.trim())} />
      <Button label={english ? 'Search' : 'Buscar'} variant="ghost" onPress={() => setAppliedSearch(search.trim())} />
      {choices.isPending ? <Text style={styles.detail}>{t.loading}</Text> : choices.isError ? <>
        <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void choices.refetch()} />
      </> : choices.data.choices.length ? choices.data.choices.map(choice => <NavRow key={choice.ref.uri} title={choice.title}
        subtitle={[choice.date, choice.account, choice.currency && choice.total_cents !== undefined ? money(choice.currency).format(choice.total_cents / 100) : choice.sphere].filter(Boolean).join(' · ')}
        onPress={() => select(choice)} />) : <Text style={styles.detail}>{t.noChoices}</Text>}
    </> : stock.isPending ? <Text style={styles.detail}>{t.loading}</Text> : stock.isError ? <>
      <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void stock.refetch()} />
    </> : !stock.data ? <Text style={styles.error}>{t.missing}</Text> : <>
      <Text style={styles.name}>{stock.data.name}</Text>
      <NavRow title={t.project} subtitle={project?.title} icon="folder-outline" onPress={() => showPicker('project')} />
      <NavRow title={t.movement} subtitle={movement?.title} icon="card-outline" onPress={() => showPicker('movement')} />
      <View style={styles.fields}>
        <View style={styles.field}><Text style={styles.detail}>{t.amount}</Text><Input accessibilityLabel={t.amount} keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} /></View>
        <View style={styles.field}><Text style={styles.detail}>{t.unit}</Text><Input accessibilityLabel={t.unit} value={unit} onChangeText={setUnit} /></View>
      </View>
      <Text style={styles.detail}>{t.paid}{movement?.currency ? ` · ${movement.currency}` : ''}</Text>
      <Input accessibilityLabel={t.paid} keyboardType="number-pad" value={paid} onChangeText={setPaid} />
      {paid && movement?.currency && Number.isSafeInteger(Number(paid)) ? <Text style={styles.detail}>
        {t.paidHint} {minorLabel(Number(paid), movement.currency)}
      </Text> : null}
      {withDoc ? <>
        <Input accessibilityLabel={t.doc} placeholder={t.doc} value={doc} onChangeText={setDoc} />
        <Input accessibilityLabel={t.revision} placeholder={t.revision} value={revision} onChangeText={setRevision} />
      </> : <Button label={t.optionalDoc} variant="ghost" onPress={() => setWithDoc(true)} />}
      <Button label={send.isPending ? t.sending : t.send} disabled={!valid || send.isPending || status === 'done'} onPress={() => send.mutate()} />
      {status === 'pending' ? <Text style={styles.detail}>{t.pending}</Text> : send.isError || status === 'failed' ? <Text accessibilityRole="alert" style={styles.error}>
        {send.data?.status === 'failed' && send.data.code === 'destination_has_no_operation' ? t.unsupported : t.failed}
      </Text> : null}
      <Text accessibilityRole="header" style={styles.name}>{t.history}</Text>
      {prior.isPending ? <Text style={styles.detail}>{t.loading}</Text> : prior.isError ? <>
        <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void prior.refetch()} />
      </> : prior.data?.reconciliations.length ? prior.data.reconciliations.map(entry => <NavRow key={entry.response.request_id} title={t.open}
        subtitle={`${t.matched} · ${minorLabel(entry.response.details.matched_minor, entry.currency)} · ${t.remaining} · ${minorLabel(entry.response.details.remaining_minor, entry.currency)}`}
        icon="open-outline" onPress={() => {
          setOpenError(false);
          void openFamilyReference(entry.response.result.uri, entry.response.result.locator)
            .then(result => setOpenError(!result.ok)).catch(() => setOpenError(true));
        }} />) : <Text style={styles.detail}>{t.empty}</Text>}
      {openError ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  heading: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  detail: { color: colors.textDim, fontSize: 14 },
  error: { color: colors.danger, fontSize: 14 },
  fields: { flexDirection: 'row', gap: space(2) },
  field: { flex: 1, minWidth: 0, gap: space(1) },
});
