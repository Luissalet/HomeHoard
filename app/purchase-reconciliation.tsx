import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { PurchaseDocumentPicker, type PurchaseDocument } from '../src/features/PurchaseDocumentPicker';
import { currencyFractionDigits, formatPurchaseMinor, parsePurchaseMinor, purchaseAmountInput } from '../src/features/purchaseAmounts';
import { itemUri, isFamilyRef } from '../src/features/familyUri';
import { flushLocal, openFamilyPaper as openFamilyReference, uiCall } from '../src/features/serverApi';
import { purchaseReceipts, receiptLineIndex, receiptLinePayments, stockDeliveries, stockRefId, type HandoffResult, type PurchaseResult, type StockRef } from '../src/features/stockHandoffs';
import { colors, fonts, space } from '../src/theme';
import { Button, Input, NavRow } from '../src/ui/components';

const text = {
  es: { title: 'Conciliar compra', back: 'Volver', project: 'Elegir proyecto', sourceProject: 'Proyecto del bulto', useSource: 'Usar proyecto del bulto', movement: 'Elegir movimiento',
    filter: 'Buscar por nombre o concepto', loading: 'Cargando…', noChoices: 'No hay resultados.', open: 'Abrir movimiento confirmado',
    retry: 'Reintentar', error: 'No se ha podido cargar la información.', offline: 'Abre HomeHoard en el ordenador para conciliar la compra.',
    send: 'Conciliar con el movimiento', sending: 'Enviando…', history: 'Compras conciliadas', applied: 'Aplicado aquí', matched: 'Conciliado en el movimiento', remaining: 'Pendiente', linePaid: 'Conciliado en esta línea',
    balance: 'Saldo pendiente del movimiento', balanceLoading: 'Consultando saldo…', balanceError: 'No se ha podido consultar el saldo.',
    fillBalance: 'Usar saldo pendiente',
    paid: 'Importe pagado', tooMuch: 'El importe supera lo que queda por conciliar en el movimiento.', amount: 'Cantidad recibida', unit: 'Unidad', empty: 'Aún no hay compras conciliadas para este objeto.',
    batch: 'Conciliar bulto', batchHint: 'Indica el importe de cada línea pagada. Deja en blanco las demás.',
    batchMissing: 'No se encuentra el justificante.', batchEmpty: 'Este bulto aún no tiene compras conciliadas.',
    optionalDoc: 'Indicar dirección y revisión', findDoc: 'Buscar justificante en la memoria',
    document: 'Documento para la conciliación', removeDoc: 'Quitar documento', doc: 'Dirección del documento', revision: 'Revisión del documento',
    failed: 'No se ha podido conciliar la compra. Puedes volver a intentarlo.', pending: 'La conciliación sigue pendiente. Vuelve a consultar enviando la misma solicitud.',
    unsupported: 'El destino aún no ofrece la operación de conciliación.', missing: 'No se encuentra la ficha de inventario.' },
  en: { title: 'Reconcile purchase', back: 'Back', project: 'Choose project', sourceProject: 'Delivery project', useSource: 'Use delivery project', movement: 'Choose transaction',
    filter: 'Search by name or description', loading: 'Loading…', noChoices: 'No results.', open: 'Open confirmed transaction',
    retry: 'Retry', error: 'Could not load the information.', offline: 'Open HomeHoard on the computer to reconcile the purchase.',
    send: 'Reconcile against transaction', sending: 'Sending…', history: 'Purchase reconciliations', applied: 'Applied here', matched: 'Matched on transaction', remaining: 'Remaining', linePaid: 'Matched on this line',
    balance: 'Remaining transaction balance', balanceLoading: 'Reading transaction balance…', balanceError: 'Could not load the transaction balance.',
    fillBalance: 'Use remaining balance',
    paid: 'Amount paid', tooMuch: 'The amount exceeds what remains to be reconciled on the transaction.', amount: 'Quantity received', unit: 'Unit', empty: 'This item has no reconciled purchases yet.',
    batch: 'Reconcile delivery', batchHint: 'Enter the amount for each paid line. Leave the other lines blank.',
    batchMissing: 'The delivery receipt could not be found.', batchEmpty: 'This delivery has no reconciled purchases yet.',
    optionalDoc: 'Enter address and revision', findDoc: 'Find supporting document in memory',
    document: 'Supporting document', removeDoc: 'Remove document', doc: 'Document address', revision: 'Document revision',
    failed: 'Could not reconcile the purchase. You can try again.', pending: 'Reconciliation is pending. Check again by sending the same request.',
    unsupported: 'The destination does not offer reconciliation yet.', missing: 'The stock item could not be found.' },
};

type ChoiceKind = 'project' | 'movement';
type Choice = { ref: StockRef; title: string; sphere?: string; currency?: string; date?: string; account?: string; total_cents?: number };
const money = (currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency });
const currencyScale = (currency: string) => 10 ** currencyFractionDigits(currency);

export default function PurchaseReconciliationScreen() {
  const { item, receipt, line } = useLocalSearchParams<{ item?: string; receipt?: string; line?: string }>();
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
  const language = english ? 'en' : 'es';
  const t = text[language];
  const batch = !!receipt && !item;
  const router = useRouter(), client = useQueryClient(), data = useData();
  const online = useSyncStatus().mode === 'online';
  const [kind, setKind] = useState<ChoiceKind | null>(null);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [project, setProject] = useState<Choice>();
  const [movement, setMovement] = useState<Choice>();
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState(english ? 'unit' : 'ud');
  const [paid, setPaid] = useState<string | null>(null);
  const [payments, setPayments] = useState<Record<number, string>>({});
  const [withDoc, setWithDoc] = useState(false);
  const [searchDocument, setSearchDocument] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<PurchaseDocument>();
  const [doc, setDoc] = useState('');
  const [revision, setRevision] = useState('');
  const [openError, setOpenError] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const stock = useQuery({ queryKey: ['purchase-source', item], enabled: !!item, queryFn: () => item ? data.getItem(item) : null });
  const prior = useQuery({ queryKey: ['purchase-reconciliations', item, batch ? receipt : undefined], enabled: online && (!!item || batch),
    queryFn: () => purchaseReceipts(item, batch ? receipt : undefined) });
  const delivery = useQuery({ queryKey: ['purchase-delivery', receipt, item], enabled: online && !!receipt,
    queryFn: () => stockDeliveries({ receipt, item }) });
  const choices = useQuery({ queryKey: ['purchase-choices', kind, appliedSearch], enabled: online && !!kind,
    queryFn: () => uiCall<{ choices: Choice[] }>('home_purchase_choices', { kind, query: appliedSearch }) });
  const balance = useQuery({ queryKey: ['purchase-balance', movement?.ref.uri], enabled: online && !!movement,
    queryFn: () => uiCall<PurchaseResult & { currency: string }>('home_purchase_balance', { movement: movement?.ref.uri }) });
  const parcel = delivery.data?.deliveries[0];
  const context = parcel?.purchase_context;
  const projectRef = project?.ref ?? context?.project;
  const scope = project ? { sphere: project.sphere, project: stockRefId(project.ref) } : context?.scope;
  const received = parcel?.response.details.applied ?? [];
  const selectedIndex = receiptLineIndex(line);
  const deliveredIndex = selectedIndex !== undefined && received[selectedIndex] && stockRefId(received[selectedIndex].item) === item
    ? selectedIndex : received.findIndex(line => stockRefId(line.item) === item);
  const deliveredLine = received[deliveredIndex];
  const deliveredAmount = parcel?.adjustments?.[deliveredIndex] ?? deliveredLine?.quantity;
  const parcelLines = received.map((line, index) => ({ index, line_id: line.line_id, item: line.item, unit: line.unit,
    received: parcel?.adjustments?.[index] ?? line.quantity, name: parcel?.item_names[stockRefId(line.item)] || stockRefId(line.item),
  })).filter(line => line.received > 0);
  const selectedLines = parcelLines.filter(line => payments[line.index]?.trim());
  const confirmedPayments = receiptLinePayments(receipt ?? '', prior.data?.reconciliations ?? []);
  const currency = movement?.currency;
  const paymentMinor = (value: string) => currency ? parsePurchaseMinor(value, currency) : null;
  const remaining = balance.data?.currency === currency ? balance.data?.remaining_minor : undefined;
  const defaultMinor = currency && movement?.total_cents !== undefined ? movement.total_cents * currencyScale(currency) / 100 : 0;
  const paidValue = paid ?? (currency ? purchaseAmountInput(remaining ?? defaultMinor, currency, language) : '');
  const assigned = selectedLines.reduce((sum, line) => sum + (paymentMinor(payments[line.index]) ?? 0), 0);
  useEffect(() => {
    if (deliveredLine && deliveredAmount !== undefined) { setQuantity(String(deliveredAmount)); setUnit(deliveredLine.unit); }
    else if (stock.data?.stock_unit) setUnit(stock.data.stock_unit);
  }, [deliveredAmount, deliveredLine, stock.data?.stock_unit]);

  const send = useMutation({
    mutationFn: async () => {
      if (!projectRef || !scope?.sphere || !movement) return;
      const origin: StockRef | undefined = batch ? parcel?.ref : stock.data ? {
        uri: itemUri(stock.data.id), revision: String(stock.data.updated_at), ...(receipt ? { locator: `delivery:${receipt}` } : {}),
      } : undefined;
      if (!origin) return;
      await flushLocal();
      const lines = batch ? selectedLines.map(({ index, item, unit, received }) => ({ line_id: `delivery:${index}`, item, unit, received,
        paid_minor: paymentMinor(payments[index]),
      })) : [{ line_id: deliveredLine?.line_id ?? item, item: deliveredLine?.item ?? origin,
        received: Number(quantity.replace(',', '.')), unit: unit.trim(), paid_minor: paymentMinor(paidValue) }];
      const fields = { movement: movement.ref, currency: movement.currency, lines,
        document: selectedDocument?.ref ?? (withDoc && doc.trim() ? { uri: doc.trim(), revision: revision.trim() } : undefined) };
      const key = JSON.stringify([origin, projectRef, scope, fields]);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      const id = attempt.current.id;
      return uiCall<HandoffResult<PurchaseResult>>('home_reconcile_purchase', {
        v: 1, request_id: id, flow_id: context?.flow_id ?? id, origin, scope, project: projectRef, payload: fields,
      });
    },
    onSuccess: result => {
      if (result?.status === 'done') {
        if (!batch) setPaid(paidValue);
        void client.invalidateQueries({ queryKey: ['purchase-reconciliations'] });
      }
      if (result?.status === 'done' || (result?.status === 'failed' && result.code === 'amount_exceeds_movement')) {
        void client.invalidateQueries({ queryKey: ['purchase-balance', movement?.ref.uri] });
      }
    },
  });
  const select = (choice: Choice) => {
    if (kind === 'project') setProject(choice);
    else {
      setMovement(choice);
      setPaid(null);
    }
    setKind(null);
    send.reset();
  };
  const showPicker = (picker: ChoiceKind) => { setKind(picker); setSearch(''); setAppliedSearch(''); };
  const amount = Number(quantity.replace(',', '.'));
  const paidLines = batch ? selectedLines.length > 0 && selectedLines.every(line => paymentMinor(payments[line.index]) !== null)
    : Number.isFinite(amount) && amount > 0 && !!unit.trim() && paymentMinor(paidValue) !== null;
  const valid = !!scope?.sphere && !!projectRef && !!movement?.currency && paidLines &&
    (!!selectedDocument || !withDoc || !doc.trim() || (isFamilyRef(doc.trim()) && !!revision.trim()));
  const status = send.data?.status;
  const problem = send.data?.status === 'failed' ? send.data.code : undefined;
  const source = batch ? delivery : stock;
  const sourceName = batch ? parcel?.display_label || parcel?.label : stock.data?.name;
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Button label={t.back} variant="ghost" onPress={() => kind ? setKind(null) : router.canGoBack() ? router.back() : router.replace('/')} />
    <Text accessibilityRole="header" style={styles.heading}>{kind === 'project' ? t.project : kind === 'movement' ? t.movement : batch ? t.batch : t.title}</Text>
    {!online ? <Text style={styles.detail}>{t.offline}</Text> : kind ? <>
      <Input accessibilityLabel={t.filter} placeholder={t.filter} value={search} onChangeText={setSearch} onSubmitEditing={() => setAppliedSearch(search.trim())} />
      <Button label={english ? 'Search' : 'Buscar'} variant="ghost" onPress={() => setAppliedSearch(search.trim())} />
      {choices.isPending ? <Text style={styles.detail}>{t.loading}</Text> : choices.isError ? <>
        <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void choices.refetch()} />
      </> : choices.data.choices.length ? choices.data.choices.map(choice => <NavRow key={choice.ref.uri} title={choice.title}
        subtitle={[choice.date, choice.account, choice.currency && choice.total_cents !== undefined ? money(choice.currency).format(choice.total_cents / 100) : choice.sphere].filter(Boolean).join(' · ')}
        onPress={() => select(choice)} />) : <Text style={styles.detail}>{t.noChoices}</Text>}
    </> : source.isPending && !!(item || receipt) ? <Text style={styles.detail}>{t.loading}</Text> : source.isError ? <>
      <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void source.refetch()} />
    </> : !sourceName ? <Text style={styles.error}>{batch ? t.batchMissing : t.missing}</Text> : <>
      <Text style={styles.name}>{sourceName}</Text>
      <NavRow title={t.project} subtitle={project?.title ?? (context ? t.sourceProject : undefined)} icon="folder-outline"
        onPress={() => showPicker('project')} />
      {context && project ? <Button label={t.useSource} variant="ghost" onPress={() => { setProject(undefined); send.reset(); }} /> : null}
      <NavRow title={t.movement} subtitle={movement?.title} icon="card-outline" onPress={() => showPicker('movement')} />
      {movement ? balance.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.balanceLoading}</Text>
        : balance.isError ? <>
          <Text style={styles.error} accessibilityRole="alert">{t.balanceError}</Text>
          <Button label={t.retry} variant="ghost" onPress={() => void balance.refetch()} />
        </> : balance.data ? <Text style={styles.detail} accessibilityLiveRegion="polite">
          {t.balance} · {formatPurchaseMinor(balance.data.remaining_minor, balance.data.currency)}
        </Text> : null : null}
      {batch ? <>
        <Text style={styles.detail}>{t.batchHint}</Text>
        {parcelLines.map(line => {
          const value = payments[line.index] ?? '';
          const available = currency && remaining !== undefined
            ? purchaseAmountInput(remaining - assigned + (paymentMinor(value) ?? 0), currency, language) : '';
          const matched = confirmedPayments.get(line.index);
          return <View key={line.index} style={styles.receiptLine}>
            <Text style={styles.name}>{line.name}</Text>
            <Text style={styles.detail}>{t.amount} · {line.received.toLocaleString(language, { maximumFractionDigits: 12 })} {line.unit}</Text>
            {matched?.size ? <Text style={styles.detail}>{t.linePaid} · {[...matched].map(([currency, amount]) =>
              formatPurchaseMinor(amount, currency)).join(' / ')}</Text> : null}
            <Input accessibilityLabel={`${t.paid} · ${line.name}`} placeholder={currency || t.paid}
              value={value} keyboardType="decimal-pad" editable={!send.isPending}
              onChangeText={value => setPayments(previous => ({ ...previous, [line.index]: value }))} />
            {available && value !== available ? <Button label={t.fillBalance} variant="ghost" disabled={send.isPending}
              onPress={() => setPayments(previous => ({ ...previous, [line.index]: available }))} /> : null}
          </View>;
        })}
      </> : <>
      <View style={styles.fields}>
        <View style={styles.field}><Text style={styles.detail}>{t.amount}</Text><Input accessibilityLabel={t.amount} keyboardType="decimal-pad" value={quantity} onChangeText={setQuantity} /></View>
        <View style={styles.field}><Text style={styles.detail}>{t.unit}</Text><Input accessibilityLabel={t.unit} value={unit} onChangeText={setUnit} /></View>
      </View>
      <Text style={styles.detail}>{t.paid}{movement?.currency ? ` · ${movement.currency}` : ''}</Text>
      <Input accessibilityLabel={t.paid} keyboardType="decimal-pad" value={paidValue} onChangeText={setPaid} />
      </>}
      {selectedDocument ? <View style={styles.receiptLine}>
        <Text style={styles.detail}>{t.document} · {selectedDocument.title}</Text>
        <Button label={t.removeDoc} variant="ghost" disabled={send.isPending} onPress={() => setSelectedDocument(undefined)} />
      </View> : null}
      {searchDocument ? <PurchaseDocumentPicker language={language} scope={scope} onClose={() => setSearchDocument(false)}
        onSelect={document => {
          setSelectedDocument(document);
          setWithDoc(false);
          setSearchDocument(false);
        }} /> : <Button label={t.findDoc} variant="ghost" disabled={send.isPending} onPress={() => setSearchDocument(true)} />}
      {withDoc && !selectedDocument ? <>
        <Input accessibilityLabel={t.doc} placeholder={t.doc} value={doc} onChangeText={setDoc} />
        <Input accessibilityLabel={t.revision} placeholder={t.revision} value={revision} onChangeText={setRevision} />
      </> : !selectedDocument ? <Button label={t.optionalDoc} variant="ghost" onPress={() => setWithDoc(true)} /> : null}
      <Button label={send.isPending ? t.sending : t.send} disabled={!valid || send.isPending || status === 'done'} onPress={() => send.mutate()} />
      {status === 'pending' ? <Text style={styles.detail}>{t.pending}</Text> : send.isError || status === 'failed' ? <Text accessibilityRole="alert" style={styles.error}>
        {problem === 'destination_has_no_operation' ? t.unsupported : problem === 'amount_exceeds_movement' ? t.tooMuch : t.failed}
      </Text> : null}
      <Text accessibilityRole="header" style={styles.name}>{t.history}</Text>
      {prior.isPending ? <Text style={styles.detail}>{t.loading}</Text> : prior.isError ? <>
        <Text style={styles.error}>{t.error}</Text><Button label={t.retry} onPress={() => void prior.refetch()} />
      </> : prior.data?.reconciliations.length ? prior.data.reconciliations.map(entry => <NavRow key={entry.response.request_id} title={t.open}
        subtitle={[
          entry.applied_minor !== undefined ? `${t.applied} · ${formatPurchaseMinor(entry.applied_minor, entry.currency)}` : '',
          `${t.matched} · ${formatPurchaseMinor(entry.response.details.matched_minor, entry.currency)}`,
          `${t.remaining} · ${formatPurchaseMinor(entry.response.details.remaining_minor, entry.currency)}`,
        ].filter(Boolean).join(' · ')}
        icon="open-outline" onPress={() => {
          setOpenError(false);
          void openFamilyReference(entry.response.result.uri, entry.response.result.locator)
            .then(result => setOpenError(!result.ok)).catch(() => setOpenError(true));
        }} />) : <Text style={styles.detail}>{batch ? t.batchEmpty : t.empty}</Text>}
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
  receiptLine: { gap: space(2), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: space(3) },
  fields: { flexDirection: 'row', gap: space(2) },
  field: { flex: 1, minWidth: 0, gap: space(1) },
});
