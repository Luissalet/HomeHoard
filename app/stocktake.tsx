import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSyncStatus } from '../src/db/useSync';
import { flushLocal, refreshFromServer, uiCall } from '../src/features/serverApi';
import { colors, fonts, space } from '../src/theme';
import { Button, Input } from '../src/ui/components';

type CountRow = { id: string; name: string; location: string; available: number | null; loaned: number; stock_unit?: string };
type Stocktake = { location: { name: string; path: string }; items: CountRow[]; updated: string[]; missing: string[] };

const phrases = {
  es: { title: 'Recontar existencias', back: 'Volver', apply: 'Aplicar recuento', applying: 'Guardando recuento…',
    available: 'Disponibles', loaned: 'Prestadas', input: 'Unidades contadas de ', unknown: 'Sin dato',
    hint: 'Anota solo las unidades que hay aquí. Las prestadas se suman al guardar.',
    loading: 'Cargando objetos…', empty: 'No hay objetos en esta ubicación.', retry: 'Reintentar',
    offline: 'Abre HomeHoard en el ordenador para recontar las existencias.',
    error: 'No se ha podido cargar el recuento.', saveError: 'No se ha podido guardar el recuento.',
    changed: 'Objetos actualizados', skipped: 'Objetos que ya no están aquí', unchanged: 'El inventario ya coincide con el recuento.' },
  en: { title: 'Count stock', back: 'Back', apply: 'Apply count', applying: 'Saving count…',
    available: 'Available', loaned: 'On loan', input: 'Counted units of ', unknown: 'Unknown',
    hint: 'Enter the units here. Any units on loan are added when you save.',
    loading: 'Loading items…', empty: 'There are no items in this location.', retry: 'Retry',
    offline: 'Open HomeHoard on the computer to count stock.',
    error: 'The stock count could not be loaded.', saveError: 'The stock count could not be saved.',
    changed: 'Items updated', skipped: 'Items that are no longer here', unchanged: 'The inventory already matches the count.' },
};

export default function StocktakeScreen() {
  const { location } = useLocalSearchParams<{ location?: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const t = phrases[Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es'];
  const queryKey = ['stocktake', location, sync.version] as const;
  const query = useQuery({ queryKey, enabled: online && Boolean(location),
    queryFn: () => uiCall<Stocktake>('home_stocktake', { location }) });
  const [values, setValues] = useState<Record<string, string>>({});
  const entered = Object.entries(values).filter(([, value]) => value.trim());
  const valid = entered.length > 0 && entered.every(([, value]) => /^\d+(?:[.,]\d+)?$/.test(value.trim()) && Number.isFinite(Number(value.replace(",", "."))));
  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const counts = Object.fromEntries(entered.map(([id, value]) => [id, Number(value.replace(",", "."))]));
      return uiCall<Stocktake>('home_stocktake', { location, counts });
    },
    onSuccess: async result => {
      client.setQueryData(queryKey, result);
      setValues({});
      await refreshFromServer().catch(() => undefined);
    },
  });
  const result = save.data;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Button label={t.back} variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
      <Text accessibilityRole="header" style={styles.heading}>{t.title}</Text>
      {!online ? <Text style={styles.dim}>{t.offline}</Text> : !location || query.isError ? (
        <View style={styles.panel}>
          <Text style={styles.error}>{t.error}</Text>
          {location ? <Button label={t.retry} onPress={() => void query.refetch()} /> : null}
        </View>
      ) : query.isPending ? (
        <Text accessibilityLiveRegion="polite" style={styles.dim}>{t.loading}</Text>
      ) : (
        <>
          <Text style={styles.name}>{query.data.location.path}</Text>
          {query.data.items.length ? <Text style={styles.dim}>{t.hint}</Text> : <Text style={styles.dim}>{t.empty}</Text>}
          {query.data.items.map(row => (
            <View key={row.id} style={styles.row}>
              <View style={styles.description}>
                <Text style={styles.name}>{row.name}</Text>
                <Text style={styles.dim}>{row.location}</Text>
                <Text style={styles.dim}>{t.available} · {row.available ?? t.unknown}{row.stock_unit ? ` ${row.stock_unit}` : ''}{row.loaned ? ' · ' + t.loaned + ' · ' + row.loaned : ''}</Text>
              </View>
              <Input accessibilityLabel={t.input + row.name} keyboardType="decimal-pad" placeholder={row.available?.toString()}
                value={values[row.id] ?? ''} style={styles.count} editable={!save.isPending}
                onChangeText={value => {
                  if (result || save.isError) save.reset();
                  setValues(previous => ({ ...previous, [row.id]: value }));
                }} />
            </View>
          ))}
          {query.data.items.length ? (
            <Button label={save.isPending ? t.applying : t.apply} disabled={!valid || save.isPending} onPress={() => save.mutate()} />
          ) : null}
          {save.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.saveError}</Text> : null}
          {result ? (
            <Text accessibilityLiveRegion="polite" style={styles.dim}>
              {result.updated.length ? t.changed + ' · ' + result.updated.length : result.missing.length ? '' : t.unchanged}
              {result.missing.length ? '\n' + t.skipped + ' · ' + result.missing.length : ''}
            </Text>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  heading: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  panel: { backgroundColor: colors.surface, padding: space(4), gap: space(3) },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, padding: space(3), gap: space(3) },
  description: { flex: 1, minWidth: 0, gap: space(1) },
  count: { width: 76, minHeight: 44, textAlign: 'center' },
  dim: { color: colors.textDim },
  error: { color: colors.danger },
});
