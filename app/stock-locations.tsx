import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../src/db/ids';
import { useSyncStatus } from '../src/db/useSync';
import { thing } from '../src/features/houseGestures';
import { ItemPicker } from '../src/features/ItemPicker';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { flushLocal, refreshFromServer, uiCall } from '../src/features/serverApi';
import { stockRefId, type StockRef } from '../src/features/stockHandoffs';
import { english, shortPlace as short, tr } from '../src/i18n';
import { colors, space, type, useWide } from '../src/theme';
import { Button, EmptyState, Input, NavRow } from '../src/ui/components';
import { Field } from '../src/ui/form';
import { Block, Datum, Dim, Note, Page, PhoneDetail } from '../src/ui/Page';

type StockPlace = { id: string; ref: StockRef; location: string; quantity: number | null; movable: number | null; reserved: number; loaned: number };
type StockGroup = { name: string; unit?: string; locations: StockPlace[] };
type Transfer = { status: 'done'; destination: StockRef; quantity: number; location: string }
  | { status: 'same_location' } | { status: 'insufficient'; movable: number | null } | { status: 'failed' };
const nowhere: LocationValue = { roomId: null, containerId: null, label: '' };

export default function StockLocationsScreen() {
  const { item } = useLocalSearchParams<{ item?: string }>();
  const router = useRouter(), client = useQueryClient(), wide = useWide();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const [picking, setPicking] = useState(false);
  const query = useQuery({ queryKey: ['stock-locations', item, sync.version], enabled: online && !!item, queryFn: () => uiCall<StockGroup>('home_stock_locations', { item }) });
  const [chosen, setChosen] = useState<string | null>(null);
  const [place, setPlace] = useState<LocationValue>(nowhere);
  const [amount, setAmount] = useState('');
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const rows = query.data?.locations ?? [];
  const from = rows.find((x) => x.id === chosen);
  const quantity = Number(amount.trim().replace(',', '.'));
  const target = place.containerId ?? place.roomId;
  const unit = query.data?.unit || tr('ud', 'unit');
  const measure = (value: number | null) => (value === null ? tr('sin dato', 'unknown') : `${value.toLocaleString(english ? 'en' : 'es', { maximumFractionDigits: 12 })} ${unit}`);
  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const args = { item: from?.id, location: target, quantity };
      const key = JSON.stringify(args);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      return uiCall<Transfer>('home_transfer_stock', { ...args, request_id: attempt.current.id });
    },
    onSuccess: async (result) => {
      if (result.status !== 'done') return;
      setChosen(null);
      setAmount('');
      attempt.current = null;
      await refreshFromServer().catch(() => undefined);
      void client.invalidateQueries();
    },
  });
  const choose = (x: StockPlace) => { setChosen(x.id); setPlace(nowhere); setAmount(x.movable ? String(x.movable) : ''); save.reset(); };
  const open = (id: string) => router.push({ pathname: '/item/[id]', params: { id } });
  const result = save.data;
  const canMove = !!from && from.movable !== null && from.movable > 0;
  const detail = from ? (
    <Block title={short(from.location) || tr('Sin sitio', 'No place')}>
      <Datum label={tr('Hay', 'There are')}>{measure(from.quantity)}</Datum>
      {from.reserved ? <Datum label={tr('Reservado', 'Reserved')}>{measure(from.reserved)}</Datum> : null}
      {from.loaned ? <Datum label={tr('Prestado', 'On loan')}>{measure(from.loaned)}</Datum> : null}
      {canMove ? <>
        <Field label={tr('Llevar a', 'Move to')}>{save.isPending ? <Dim>{place.label}</Dim> : <LocationPicker value={place} language={english ? 'en' : 'es'} onChange={(value) => { setPlace(value); save.reset(); }} />}</Field>
        <Field label={tr(`Cuánto (${unit})`, `How much (${unit})`)}>
          <Input accessibilityLabel={tr('Cantidad que se lleva', 'Quantity to move')} keyboardType="decimal-pad" value={amount} editable={!save.isPending} onChangeText={(value) => { setAmount(value); save.reset(); }} />
        </Field>
      </> : null}
      <View style={styles.line}>
        {canMove ? <Button label={save.isPending ? tr('Moviendo…', 'Moving…') : tr('Mover', 'Move')} disabled={!target || !Number.isFinite(quantity) || quantity <= 0 || save.isPending} onPress={() => save.mutate()} /> : null}
        <Button label={tr('Abrir ficha', 'Open item')} variant="ghost" onPress={() => open(from.id)} />
      </View>
      {save.isError || result?.status === 'failed' ? <Text accessibilityRole="alert" style={styles.error}>{tr('No se ha podido mover.', 'It could not be moved.')}</Text> : null}
      {result?.status === 'same_location' ? <Text accessibilityRole="alert" style={styles.error}>{tr('Ya está ahí: elige otro sitio.', 'It is already there: choose another place.')}</Text> : null}
      {result?.status === 'insufficient' ? <Text accessibilityRole="alert" style={styles.error}>{tr(`Solo se pueden mover ${measure(result.movable)}.`, `Only ${measure(result.movable)} can be moved.`)}</Text> : null}
    </Block>
  ) : null;
  return (
    <Page title={query.data ? tr(`Dónde hay ${query.data.name}`, `Where ${query.data.name} is`) : tr('Existencias por sitio', 'Stock by place')} back count={rows.length || null} inspector={wide ? detail : undefined}>
      {result?.status === 'done' ? <Note action={tr('Abrir ficha de destino', 'Open it there')} onAction={() => open(stockRefId(result.destination))}>{tr(`${measure(result.quantity)} en ${short(result.location)}.`, `${measure(result.quantity)} now in ${short(result.location)}.`)}</Note> : null}
      {!online ? <Note>{tr('Las existencias las lleva el ordenador: enciéndelo para verlas.', 'The computer keeps the stock: turn it on to see it.')}</Note>
        : !item ? <EmptyState title={tr('¿De qué quieres ver las existencias?', 'Whose stock do you want to see?')}><Button label={tr('Elegir objeto', 'Choose item')} onPress={() => setPicking(true)} /></EmptyState>
        : query.isPending ? <Note>{tr('Buscando…', 'Looking…')}</Note>
        : query.isError ? <Note error action={tr('Reintentar', 'Retry')} onAction={() => void query.refetch()}>{tr('No se han podido consultar las existencias.', 'The stock could not be loaded.')}</Note>
        : !rows.length ? <EmptyState title={tr('No está en ningún sitio', 'It is not in any place')} />
        : rows.map((x) => (
          <NavRow key={x.id} icon="location-outline" title={short(x.location) || tr('Sin sitio', 'No place')} selected={wide ? chosen === x.id : undefined} mark={thing('item', x.id, query.data.name)} onPress={() => choose(x)} onOpen={() => open(x.id)}
            subtitle={[measure(x.quantity), x.reserved ? tr(`${x.reserved} reservadas`, `${x.reserved} reserved`) : '', x.loaned ? tr(`${x.loaned} prestadas`, `${x.loaned} on loan`) : ''].filter(Boolean).join(', ')} />
        ))}
      <PhoneDetail title={query.data?.name ?? ''} open={!!from} onClose={() => setChosen(null)}>{detail}</PhoneDetail>
      <ItemPicker title={tr('Elegir objeto', 'Choose item')} visible={picking} onClose={() => setPicking(false)} onPick={(id) => router.setParams({ item: id })} />
    </Page>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  error: { color: colors.danger, fontSize: type.f2 },
});
