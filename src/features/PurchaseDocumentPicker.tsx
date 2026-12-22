import { useMutation } from '@tanstack/react-query';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, space, type } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import { uiCall } from './serverApi';
import type { StockRef } from './stockHandoffs';

export type PurchaseDocument = { title: string; ref: StockRef };
type DocumentHit = { title: string; uri: string };

const text = {
  es: { query: 'Título o palabras del documento', search: 'Buscar', loading: 'Buscando documentos…',
    empty: 'No hay documentos con esas palabras.', error: 'No se ha podido buscar en la memoria central.',
    resolving: 'Consultando la revisión…', unavailable: 'No se ha podido recuperar la revisión de ese documento.',
    retry: 'Reintentar', close: 'Cerrar búsqueda' },
  en: { query: 'Document title or keywords', search: 'Search', loading: 'Finding documents…',
    empty: 'No documents match those words.', error: 'Could not search central memory.',
    resolving: 'Looking up the revision…', unavailable: 'Could not retrieve that document’s revision.',
    retry: 'Retry', close: 'Close search' },
};

export function PurchaseDocumentPicker({ language, scope, onSelect, onClose }: {
  language: 'es' | 'en'; scope?: { sphere?: string; project?: string; world?: string };
  onSelect: (document: PurchaseDocument) => void; onClose: () => void;
}) {
  const t = text[language];
  const [query, setQuery] = useState('');
  const search = useMutation({ mutationFn: (words: string) =>
    uiCall<{ documents: DocumentHit[] }>('home_purchase_documents', { action: 'search', query: words, scope }) });
  const resolve = useMutation({ mutationFn: (hit: DocumentHit) =>
    uiCall<{ document: PurchaseDocument }>('home_purchase_documents', { action: 'resolve', uri: hit.uri, scope }),
    onSuccess: ({ document }, hit) => onSelect({ ...document, title: hit.title }),
  });
  const start = () => {
    if (!query.trim()) return;
    resolve.reset();
    search.mutate(query.trim());
  };
  return <View style={styles.group}>
    <Input accessibilityLabel={t.query} placeholder={t.query} value={query} editable={!resolve.isPending}
      onChangeText={setQuery} onSubmitEditing={start} />
    <Button label={search.isError ? t.retry : t.search} variant="ghost"
      disabled={!query.trim() || search.isPending || resolve.isPending} onPress={start} />
    {search.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.loading}</Text> : null}
    {search.isError ? <Text style={styles.error} accessibilityRole="alert">{t.error}</Text> : null}
    {search.isSuccess && !search.data.documents.length ? <Text style={styles.detail}>{t.empty}</Text> : null}
    {search.data?.documents.map(hit => <NavRow key={hit.uri} title={hit.title} icon="document-text-outline"
      onPress={() => { if (!resolve.isPending) resolve.mutate(hit); }} />)}
    {resolve.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.resolving}</Text> : null}
    {resolve.isError ? <>
      <Text style={styles.error} accessibilityRole="alert">{t.unavailable}</Text>
      <Button label={t.retry} variant="ghost" onPress={() => { if (resolve.variables) resolve.mutate(resolve.variables); }} />
    </> : null}
    <Button label={t.close} variant="ghost" disabled={resolve.isPending} onPress={onClose} />
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: space(2), marginVertical: space(2) },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
