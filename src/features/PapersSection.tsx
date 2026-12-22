// «Papeles» y «Manual» del objeto: documentos de Kafka's Hoard vinculados (factura, garantía, manual…), su garantía,
// vincular uno existente, subir uno nuevo y buscar dentro de los manuales con cita de página. Todo pasa por el ordenador
// y el Hoard Hub; cuando no están, se dice por qué.
import { said, tr } from '../i18n';
import { Ionicons } from '../ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import type { ID } from '../db/types';
import { useSyncStatus } from '../db/useSync';
import { colors, space, type } from '../theme';
import { Button, Input } from '../ui/components';
import { Badge, Segmented } from '../ui/form';
import { useToast } from '../ui/ToastProvider';
import { SheetShell } from './CreateSheets';
import { formatDay } from './dates';
import { MemoryPapers } from './MemoryPapers';
import { warrantyLine } from './ItemCardSection';
import {
  flushLocal, itemPapers, kafkaDocUrl, kafkaSearch, kafkaUpload, manualSearch, OFFLINE_MESSAGE, openFamilyPaper, pickFileBase64, refreshFromServer,
  type KafkaDoc, type ManualHit,
} from './serverApi';

const UPLOAD_KINDS = [
  { key: 'invoice', label: tr('Factura', 'Invoice') },
  { key: 'receipt', label: tr('Ticket', 'Receipt') },
  { key: 'warranty', label: tr('Garantía', 'Warranty') },
  { key: 'manual', label: 'Manual' },
] as const;

function PaperLink({ docId, uri, locator, page, label, cite }: {
  docId: string; uri?: string | null; locator?: string | null; page?: number; label: string; cite?: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const toast = useToast();
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
  async function open() {
    setOpening(true);
    try {
      const result = uri ? await openFamilyPaper(uri, locator).catch(() => null) : null;
      if (result?.opened) {
        if (result.exact === false) toast(english ? 'Opened on the application home page.' : 'Se ha abierto la portada de la aplicación.');
      } else {
        await Linking.openURL(kafkaDocUrl(docId, page));
      }
    } catch {
      toast(english ? 'The document could not be opened.' : 'No se ha podido abrir el documento.');
    } finally {
      setOpening(false);
    }
  }
  return (
    <Pressable accessibilityRole="link" accessibilityState={{ busy: opening }} disabled={opening} onPress={() => void open()}>
      <Text style={cite ? styles.cite : styles.docTitle}>{label}</Text>
    </Pressable>
  );
}

function Snippet({ text }: { text: string }) {
  const parts = text.split('**');
  return <Text style={styles.v}>{parts.map((p, i) => <Text key={i} style={i % 2 ? styles.hit : undefined}>{p}</Text>)}</Text>;
}

export function PapersSection({ itemId, itemName }: { itemId: ID; itemName: string }) {
  const data = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const sync = useSyncStatus();
  const connected = sync.base !== null && (sync.mode === 'online' || sync.mode === 'demo');
  const [linking, setLinking] = useState(false);
  const [uploadKind, setUploadKind] = useState<string>('invoice');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ results: ManualHit[]; message?: string | null } | null>(null);
  const details = useQuery({ queryKey: ['details', itemId], queryFn: () => data.getItemDetails(itemId) });
  const linked = details.data?.kafka_doc_ids ?? [];
  const papers = useQuery({
    queryKey: ['papers', itemId, linked.join(',')],
    enabled: connected,
    retry: false,
    queryFn: async () => {
      await flushLocal();
      return itemPapers(itemId);
    },
  });

  async function setLinks(ids: string[]) {
    await data.saveItemDetails(itemId, { kafka_doc_ids: ids });
    await flushLocal();
    await qc.invalidateQueries();
  }

  async function upload() {
    const file = await pickFileBase64();
    if (!file) return;
    setBusy(true);
    try {
      await flushLocal();
      const r = await kafkaUpload(itemId, uploadKind, file.name, file.data);
      if (!r.ok) {
        toast(r.message ?? tr('Kafka no ha podido archivarlo', 'Kafka could not file it'));
        return;
      }
      await refreshFromServer();
      await qc.invalidateQueries();
      toast(r.duplicate_of ? tr('Kafka ya tenía ese documento: queda vinculado', 'Kafka already had that document: it is now linked') : tr('Archivado en Kafka y vinculado', 'Filed in Kafka and linked'));
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('No se pudo subir', 'It could not be uploaded'));
    } finally {
      setBusy(false);
    }
  }

  async function search() {
    if (query.trim().length < 2) return;
    try {
      await flushLocal();
      const r = await manualSearch(itemId, query.trim());
      setHits({ results: r.results ?? [], message: r.message });
    } catch (e) {
      setHits({ results: [], message: e instanceof Error ? e.message : tr('No se pudo buscar', 'The search failed') });
    }
  }

  const p = papers.data;
  const kafkaProblem = p && !p.kafka.ok ? said(p.kafka.message ?? '') : null;
  const docs = p?.documents ?? [];
  const warranty = p?.kafka_warranty;

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Ionicons name="folder-open-outline" size={16} color={colors.textDim} />
        <Text style={styles.title}>{tr('Papeles', 'Papers')}</Text>
        <View style={{ flex: 1 }} />
        {linked.length ? <Text style={styles.dim}>{linked.length === 1 ? tr('1 documento', '1 document') : tr(`${linked.length} documentos`, `${linked.length} documents`)}</Text> : null}
      </View>
      {!connected ? (
        <Text style={styles.dim}>
          {tr('Las facturas, garantías y manuales están en Kafka, en el ordenador.', 'Invoices, warranties and manuals are in Kafka, on the computer.')} {OFFLINE_MESSAGE}
        </Text>
      ) : (
        <View style={{ gap: space(2) }}>
          {papers.isLoading ? <Text style={styles.dim}>{tr('Consultando Kafka…', 'Asking Kafka…')}</Text> : null}
          {papers.error ? <Text style={styles.warn}>{(papers.error as Error).message}</Text> : null}
          {kafkaProblem ? <Text style={styles.warn}>{kafkaProblem}</Text> : null}
          {docs.map((d) => (
            <View key={d.id} style={styles.doc}>
              <View style={{ flex: 1 }}>
                <PaperLink docId={d.id} uri={d.uri} label={d.title ?? d.id} />
                <Text style={styles.dim}>{[d.kind_label ?? d.kind, d.issuer, d.issue_date ? formatDay(d.issue_date) : null].filter(Boolean).join(', ')}</Text>
              </View>
              <Pressable accessibilityLabel={tr(`Desvincular ${d.title ?? d.id}`, `Unlink ${d.title ?? d.id}`)} hitSlop={8} onPress={() => setLinks(linked.filter((x) => x !== d.id))}>
                <Ionicons name="close-circle-outline" size={20} color={colors.textDim} />
              </Pressable>
            </View>
          ))}
          {p?.missing?.length ? <Text style={styles.dim}>{tr(`${p.missing.length} vinculados ya no están en Kafka.`, `${p.missing.length} linked are no longer in Kafka.`)}</Text> : null}
          {warranty ? (
            <View style={styles.warranty}>
              <Badge label={warranty.active ? tr('En garantía', 'In warranty') : tr('Garantía terminada', 'Warranty ended')} tone={warranty.active ? 'good' : 'dim'} />
              <Text style={styles.v}>{warrantyLine(warranty.until)?.text}</Text>
              <Text style={styles.dim}>{warranty.basis} {warranty.cite}</Text>
              {details.data?.warranty_until !== warranty.until ? (
                <Pressable onPress={async () => { await data.saveItemDetails(itemId, { warranty_until: warranty.until, warranty_source: 'kafka' }); await qc.invalidateQueries(); toast(tr('Garantía copiada a la ficha', 'Warranty copied to the details')); }}>
                  <Text style={styles.link}>{tr('Usar esta fecha en la ficha', 'Use this date in the details')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <View style={styles.actions}>
            <Segmented options={UPLOAD_KINDS.map((k) => ({ key: k.key as string, label: k.label }))} value={uploadKind} onChange={setUploadKind} />
            <Button label={busy ? tr('Subiendo…', 'Uploading…') : tr('Subir', 'Upload')} icon="add" variant="ghost" disabled={busy} onPress={() => { void upload(); }} />
            <Button label={tr('Vincular uno que ya esté', 'Link an existing one')} variant="ghost" onPress={() => setLinking(true)} />
          </View>

          <MemoryPapers itemId={itemId} itemName={itemName} />
          <View style={styles.sep} />
          <View style={styles.head}>
            <Ionicons name="book-outline" size={16} color={colors.textDim} />
            <Text style={styles.title}>Manual</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space(2) }}>
            <Input style={{ flex: 1, minWidth: 0 }} value={query} onChangeText={setQuery} placeholder={tr('Buscar en el manual', 'Search the manual')} accessibilityLabel={tr('Buscar en el manual', 'Search the manual')} onSubmitEditing={search} />
            <Button label={tr('Buscar', 'Search')} variant="ghost" onPress={search} />
          </View>
          {hits?.results.map((h, i) => (
            <View key={`${h.doc_id}-${h.page}-${i}`} style={styles.doc}>
              <View style={{ flex: 1, gap: 2 }}>
                <Snippet text={h.snippet} />
                <PaperLink docId={h.doc_id} uri={h.uri} locator={h.locator} page={h.page} cite
                  label={[h.title, 'p. ' + h.page, h.cite].join(', ')} />
              </View>
            </View>
          ))}
          {hits && !hits.results.length && hits.message ? <Text style={styles.dim}>{hits.message}</Text> : null}
        </View>
      )}
      <LinkSheet visible={linking} onClose={() => setLinking(false)} linked={linked} itemName={itemName} onLink={(doc) => setLinks([...linked, doc.id])} />
    </View>
  );
}

function LinkSheet({ visible, onClose, linked, itemName, onLink }: { visible: boolean; onClose: () => void; linked: string[]; itemName: string; onLink: (d: KafkaDoc) => void }) {
  const [query, setQuery] = useState(itemName);
  const [submitted, setSubmitted] = useState(itemName);
  const q = useQuery({ queryKey: ['kafkaSearch', submitted, visible], enabled: visible, retry: false, queryFn: () => kafkaSearch(submitted) });
  const docs = (q.data?.documents ?? []).filter((d) => !linked.includes(d.id));
  return (
    <SheetShell title={tr('Vincular un documento de Kafka', 'Link a document from Kafka')} visible={visible} onClose={onClose}>
      <View style={{ flexDirection: 'row', gap: space(2) }}>
        <Input style={{ flex: 1, minWidth: 0 }} value={query} onChangeText={setQuery} placeholder={tr('Título, emisor o texto', 'Title, issuer or text')} accessibilityLabel={tr('Buscar en Kafka', 'Search in Kafka')} onSubmitEditing={() => setSubmitted(query)} />
        <Button label={tr('Buscar', 'Search')} variant="ghost" onPress={() => setSubmitted(query)} />
      </View>
      {q.isLoading ? <Text style={styles.dim}>{tr('Buscando en Kafka…', 'Searching in Kafka…')}</Text> : null}
      {q.error ? <Text style={styles.warn}>{(q.error as Error).message}</Text> : null}
      {q.data && !q.data.ok ? <Text style={styles.warn}>{q.data.message}</Text> : null}
      {docs.map((d) => (
        <Pressable key={d.id} style={styles.doc} accessibilityRole="button" onPress={() => { onLink(d); onClose(); }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.docTitle}>{d.title ?? d.id}</Text>
            <Text style={styles.dim}>{[d.kind_label ?? d.kind, d.issuer, d.issue_date ? formatDay(d.issue_date) : null].filter(Boolean).join(', ')}</Text>
            {d.snippet ? <Snippet text={d.snippet} /> : null}
          </View>
          <Ionicons name="link-outline" size={20} color={colors.accent} />
        </Pressable>
      ))}
      {q.data?.ok && !docs.length ? <Text style={styles.dim}>{tr('Kafka no tiene documentos que encajen.', 'Kafka has no matching documents.')}</Text> : null}
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  card: { borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: space(3), gap: space(2) },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  dim: { color: colors.textDim, fontSize: type.f2 },
  warn: { color: colors.warn, fontSize: type.f2, fontWeight: '600' },
  doc: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(1.5), borderBottomWidth: 1, borderBottomColor: colors.border },
  docTitle: { color: colors.text, fontSize: type.f2, fontWeight: '500' },
  warranty: { gap: space(1) },
  actions: { flexDirection: 'row', gap: space(2), flexWrap: 'wrap' },
  link: { color: colors.text, textDecorationLine: 'underline', fontSize: type.f2 },
  v: { color: colors.text, fontSize: type.f2 },
  hit: { fontWeight: '600', backgroundColor: colors.litSoft, color: colors.text },
  cite: { color: colors.accent, fontSize: type.f1, fontWeight: '600' },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: space(2) },
});
