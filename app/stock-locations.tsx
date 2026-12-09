import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useSyncStatus } from '../src/db/useSync';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { flushLocal, refreshFromServer, uiCall } from '../src/features/serverApi';
import { stockRefId, type StockRef } from '../src/features/stockHandoffs';
import { colors, fonts, space } from '../src/theme';
import { Button, Input, NavRow } from '../src/ui/components';

const messages = {
  es: { title: 'Existencias por ubicación', back: 'Volver', loading: 'Buscando existencias…', empty: 'No hay ubicaciones registradas.',
    offline: 'Abre HomeHoard en el ordenador para consultar y trasladar existencias.', missing: 'No se encuentra la ficha de inventario.',
    error: 'No se han podido consultar las existencias.', retry: 'Reintentar', transfer: 'Trasladar desde aquí', source: 'Origen',
    amount: 'Cantidad que vas a trasladar', send: 'Trasladar cantidad', moving: 'Trasladando…', cancel: 'Cancelar',
    moved: 'Cantidad trasladada', open: 'Abrir ficha de destino', failed: 'No se ha podido trasladar la cantidad.',
    insufficient: 'Disponible para trasladar', same: 'Elige una ubicación distinta del origen.',
    reserved: 'Reservado', loaned: 'Prestado', unknown: 'Sin dato', unit: 'ud' },
  en: { title: 'Stock by location', back: 'Back', loading: 'Looking up stock…', empty: 'There are no recorded locations.',
    offline: 'Open HomeHoard on the computer to see and transfer stock.', missing: 'The stock item could not be found.',
    error: 'Could not load stock.', retry: 'Retry', transfer: 'Transfer from here', source: 'Source',
    amount: 'Quantity to transfer', send: 'Transfer quantity', moving: 'Transferring…', cancel: 'Cancel',
    moved: 'Quantity transferred', open: 'Open destination item', failed: 'Could not transfer stock.',
    insufficient: 'Available to transfer', same: 'Choose a different destination.',
    reserved: 'Reserved', loaned: 'On loan', unknown: 'Unknown', unit: 'unit' },
};

type StockPlace = { id: string; ref: StockRef; location: string; quantity: number | null; movable: number | null; reserved: number; loaned: number };
type StockGroup = { name: string; unit?: string; locations: StockPlace[] };
type Transfer = { status: 'done'; destination: StockRef; quantity: number; location: string }
  | { status: 'same_location' } | { status: 'insufficient'; movable: number | null } | { status: 'failed' };
const emptyPlace: LocationValue = { roomId: null, containerId: null, label: '' };

export default function StockLocationsScreen() {
  const { item } = useLocalSearchParams<{ item?: string }>();
  const language = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es';
  const t = messages[language];
  const router = useRouter(), client = useQueryClient();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const query = useQuery({ queryKey: ['stock-locations', item, sync.version], enabled: online && !!item,
    queryFn: () => uiCall<StockGroup>('home_stock_locations', { item }) });
  const [selected, setSelected] = useState<StockPlace>();
  const [place, setPlace] = useState<LocationValue>(emptyPlace);
  const [amount, setAmount] = useState('');
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const quantity = Number(amount.trim().replace(',', '.'));
  const target = place.containerId ?? place.roomId;
  const unit = query.data?.unit || t.unit;
  const measure = (value: number | null) => value === null ? t.unknown : `${value.toLocaleString(language, { maximumFractionDigits: 12 })} ${unit}`;
  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const args = { item: selected?.id, location: target, quantity };
      const key = JSON.stringify(args);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      return uiCall<Transfer>('home_transfer_stock', { ...args, request_id: attempt.current.id });
    },
    onSuccess: async result => {
      if (result.status !== 'done') return;
      setSelected(undefined);
      setAmount('');
      attempt.current = null;
      await refreshFromServer().catch(() => undefined);
      void client.invalidateQueries();
    },
  });
  const choose = (row: StockPlace) => {
    setSelected(row);
    setPlace(emptyPlace);
    setAmount('');
    save.reset();
  };
  const open = (id: string) => router.push({ pathname: '/item/[id]', params: { id } });
  const result = save.data;
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Button label={t.back} variant="ghost" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    <Text accessibilityRole="header" style={styles.heading}>{t.title}</Text>
    {!online ? <Text style={styles.dim}>{t.offline}</Text> : !item ? <Text style={styles.dim}>{t.missing}</Text> : query.isPending ? (
      <Text accessibilityLiveRegion="polite" style={styles.dim}>{t.loading}</Text>
    ) : query.isError ? <>
      <Text accessibilityRole="alert" style={styles.error}>{t.error}</Text>
      <Button label={t.retry} variant="ghost" onPress={() => void query.refetch()} />
    </> : <>
      <Text style={styles.name}>{query.data.name}</Text>
      {result?.status === 'done' ? <View style={styles.panel}>
        <Text accessibilityLiveRegion="polite" style={styles.name}>{t.moved} · {measure(result.quantity)}</Text>
        <NavRow icon="cube-outline" title={t.open} subtitle={result.location} onPress={() => open(stockRefId(result.destination))} />
      </View> : null}
      {selected ? <View style={styles.panel}>
        <Text style={styles.name}>{t.source} · {selected.location}</Text>
        <Text style={styles.dim}>{t.insufficient} · {measure(selected.movable)}</Text>
        {save.isPending ? <Text style={styles.dim}>{place.label}</Text> :
          <LocationPicker value={place} language={language} onChange={value => { setPlace(value); save.reset(); }} />}
        <Text style={styles.dim}>{t.amount} · {unit}</Text>
        <Input accessibilityLabel={t.amount} keyboardType="decimal-pad" value={amount} editable={!save.isPending}
          onChangeText={value => { setAmount(value); save.reset(); }} />
        <Button label={save.isPending ? t.moving : t.send} disabled={!target || !Number.isFinite(quantity) || quantity <= 0 || save.isPending}
          onPress={() => save.mutate()} />
        <Button label={t.cancel} disabled={save.isPending} variant="ghost" onPress={() => { setSelected(undefined); save.reset(); }} />
        {save.isError || result?.status === 'failed' ? <Text accessibilityRole="alert" style={styles.error}>{t.failed}</Text> : null}
        {result?.status === 'same_location' ? <Text accessibilityRole="alert" style={styles.error}>{t.same}</Text> : null}
        {result?.status === 'insufficient' ? <Text accessibilityRole="alert" style={styles.error}>{t.insufficient} · {measure(result.movable)}</Text> : null}
      </View> : null}
      {query.data.locations.length ? query.data.locations.map(row => <View style={styles.panel} key={row.id}>
        <NavRow icon="location-outline" title={row.location || t.unknown} subtitle={measure(row.quantity)} onPress={() => open(row.id)} />
        {row.reserved || row.loaned ? <Text style={styles.dim}>{[row.reserved ? `${t.reserved} · ${measure(row.reserved)}` : '',
          row.loaned ? `${t.loaned} · ${measure(row.loaned)}` : ''].filter(Boolean).join(' · ')}</Text> : null}
        {row.movable !== null && row.movable > 0 && !selected ? <Button label={t.transfer} variant="ghost" onPress={() => choose(row)} /> : null}
      </View>) : <Text style={styles.dim}>{t.empty}</Text>}
    </>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', width: '100%', maxWidth: 720, padding: space(5), gap: space(4), paddingBottom: space(20) },
  heading: { color: colors.text, fontSize: 28, fontFamily: fonts.serif, fontWeight: '700' },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  dim: { color: colors.textDim, fontSize: 14 },
  error: { color: colors.danger, fontSize: 14 },
  panel: { gap: space(2), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: space(3) },
});
