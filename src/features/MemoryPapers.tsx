import { useMutation, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { colors, space } from '../theme';
import { Button, Input } from '../ui/components';
import { FamilyRef } from './FamilyRelated';
import { flushLocal, refreshFromServer, uiCall } from './serverApi';

type DocumentHit = { title: string; uri: string };
type SearchResult = { ok: boolean; documents: DocumentHit[] };

const phrases = {
  es: { open: 'Buscar documentos en la memoria central', query: 'Título o palabras del documento', search: 'Buscar',
    loading: 'Buscando en las otras aplicaciones…', empty: 'No hay documentos con esas palabras.',
    error: 'La memoria central no ha podido contestar.', retry: 'Reintentar', attached: 'Documento vinculado.',
    attach: 'Vincular papel', warranty: 'Usar como garantía', attachError: 'No se ha podido vincular el documento.' },
  en: { open: 'Find documents in central memory', query: 'Document title or keywords', search: 'Search',
    loading: 'Looking in the other apps…', empty: 'No documents match those words.',
    error: 'The central memory could not answer.', retry: 'Retry', attached: 'Document linked.',
    attach: 'Link document', warranty: 'Use as warranty', attachError: 'The document could not be linked.' },
};

export function MemoryPapers({ itemId, itemName }: { itemId: string; itemName: string }) {
  const online = useSyncStatus().mode === 'online';
  const client = useQueryClient();
  const t = phrases[Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es'];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(itemName);
  const search = useMutation({
    mutationFn: async (words: string) => {
      await flushLocal();
      return uiCall<SearchResult>('home_memory_documents', { item: itemId, query: words });
    },
  });
  const attach = useMutation({
    mutationFn: ({ uri, warranty }: { uri: string; warranty: boolean }) =>
      uiCall('home_memory_documents', { action: 'attach', item: itemId, uri, warranty }),
    onSuccess: async () => {
      await refreshFromServer();
      await client.invalidateQueries();
    },
  });
  if (!online) return null;
  if (!open) return <Button label={t.open} variant="ghost" onPress={() => { setOpen(true); search.mutate(query); }} />;
  const failed = search.isError || search.data?.ok === false;
  return (
    <View style={{ gap: space(2) }}>
      <Input accessibilityLabel={t.query} placeholder={t.query} value={query} onChangeText={setQuery} onSubmitEditing={() => search.mutate(query)} />
      <Button label={failed ? t.retry : t.search} variant="ghost" disabled={search.isPending} onPress={() => search.mutate(query)} />
      {search.isPending ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textDim }}>{t.loading}</Text> : null}
      {failed ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t.error}</Text> : null}
      {search.data?.ok && !search.data.documents.length ? <Text style={{ color: colors.textDim }}>{t.empty}</Text> : null}
      {search.data?.documents.map(doc => (
        <View key={doc.uri} style={{ gap: space(2), padding: space(3), backgroundColor: colors.surface2 }}>
          <Text style={{ color: colors.text, fontWeight: '700' }}>{doc.title}</Text>
          <FamilyRef value={doc.uri} style={{ color: colors.accent }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2) }}>
            <Button label={t.attach} variant="ghost" disabled={attach.isPending} onPress={() => attach.mutate({ uri: doc.uri, warranty: false })} />
            <Button label={t.warranty} variant="ghost" disabled={attach.isPending} onPress={() => attach.mutate({ uri: doc.uri, warranty: true })} />
          </View>
        </View>
      ))}
      {attach.isSuccess ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textDim }}>{t.attached}</Text> : null}
      {attach.isError ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t.attachError}</Text> : null}
    </View>
  );
}
