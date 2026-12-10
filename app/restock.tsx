import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSyncStatus } from '../src/db/useSync';
import { flushLocal, uiCall } from '../src/features/serverApi';
import { formatRestockAmount, RestockOrders, type RestockRow } from '../src/features/RestockOrders';
import { colors, fonts, space } from '../src/theme';
import { Button, Input, NavRow } from '../src/ui/components';

type Restock = { items: RestockRow[] };

const phrases = {
  es: { title: 'Reposición', back: 'Volver', minimum: 'Existencias mínimas', save: 'Guardar mínimo', saved: 'Mínimo guardado.',
    hint: 'Con cero, este objeto deja de aparecer en Reposición.', amount: 'Disponibles', missing: 'Por reponer', incoming: 'En camino', toOrder: 'Por pedir', unknown: 'Sin dato',
    loading: 'Comprobando existencias…', empty: 'No hay objetos por reponer.', retry: 'Reintentar',
    offline: 'Abre HomeHoard en el ordenador para comprobar las existencias.', error: 'No se ha podido completar la operación.' },
  en: { title: 'Restock', back: 'Back', minimum: 'Minimum stock', save: 'Save minimum', saved: 'Minimum saved.',
    hint: 'Set zero to remove this item from Restock.', amount: 'Available', missing: 'To restock', incoming: 'Incoming', toOrder: 'To order', unknown: 'Unknown',
    loading: 'Checking stock…', empty: 'There are no items to restock.', retry: 'Retry',
    offline: 'Open HomeHoard on the computer to check stock.', error: 'The operation could not be completed.' },
};

export default function RestockScreen() {
  const { item, order } = useLocalSearchParams<{ item?: string; order?: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const language = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es';
  const t = phrases[language];
  const query = useQuery({
    queryKey: ['restock', item, sync.version],
    placeholderData: previous => previous,
    enabled: online && !order,
    queryFn: () => uiCall<Restock>('home_restock', item ? { item } : {}),
  });
  const row = item ? query.data?.items[0] : undefined;
  const measure = (value: number | null | undefined, unit?: string) => value === undefined || value === null ? t.unknown
    : formatRestockAmount(value, unit, language);
  const [minimum, setMinimum] = useState('');
  useEffect(() => { if (row) setMinimum(String(row.minimum)); }, [row?.id, row?.minimum]);

  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      return uiCall<Restock>('home_restock', { action: 'set', item, minimum: Number(minimum) });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['restock'] }),
  });
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Button label={t.back} variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
      <Text accessibilityRole="header" style={styles.heading}>{t.title}</Text>
      {!online ? <Text style={styles.dim}>{t.offline}</Text> : order ? <RestockOrders rows={[]} order={order} language={language} /> : query.isPending ? (
        <Text style={styles.dim} accessibilityLiveRegion="polite">{t.loading}</Text>
      ) : query.isError ? (
        <View style={styles.panel}>
          <Text style={styles.error}>{t.error}</Text>
          <Button label={t.retry} onPress={() => void query.refetch()} />
        </View>
      ) : row ? (
        <View style={styles.panel}>
          <Text style={styles.item}>{row.name}</Text>
          <Text style={styles.dim}>{t.amount} · {measure(row.available, row.unit)}</Text>
          {row.on_order ? <Text style={styles.dim}>{t.incoming} · {measure(row.on_order, row.unit)} · {t.toOrder} · {measure(row.to_order, row.unit)}</Text> : null}
          <Text style={styles.dim}>{t.minimum}</Text>
          <Input accessibilityLabel={t.minimum} value={minimum} onChangeText={value => { setMinimum(value); save.reset(); }} keyboardType="number-pad" />
          <Text style={styles.dim}>{t.hint}</Text>
          <Button label={t.save} disabled={save.isPending || !/^\d+$/.test(minimum)} onPress={() => save.mutate()} />
          {save.isError ? <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text> : null}
          {save.isSuccess ? <Text accessibilityLiveRegion="polite" style={styles.dim}>{t.saved}</Text> : null}
        </View>
      ) : <>
        <RestockOrders rows={query.data.items} language={language} />
        {query.data.items.length ? query.data.items.map(entry => (
        <NavRow
          key={entry.id} icon="cube-outline" title={entry.name}
          subtitle={[`${t.missing} · ${measure(entry.missing, entry.unit)}`,
            entry.on_order ? `${t.incoming} · ${measure(entry.on_order, entry.unit)}` : '',
            entry.on_order ? `${t.toOrder} · ${measure(entry.to_order, entry.unit)}` : '', entry.location].filter(Boolean).join('  ·  ')}
          onPress={() => router.push({ pathname: '/item/[id]', params: { id: entry.id } })}
        />
        )) : <Text style={styles.dim}>{t.empty}</Text>}
      </>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  heading: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  item: { color: colors.text, fontSize: 16, fontWeight: '700' },
  panel: { backgroundColor: colors.surface, padding: space(4), gap: space(3) },
  dim: { color: colors.textDim },
  error: { color: colors.danger },
});
