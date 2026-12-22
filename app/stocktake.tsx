import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSyncStatus } from '../src/db/useSync';
import { thing } from '../src/features/houseGestures';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { flushLocal, refreshFromServer, uiCall } from '../src/features/serverApi';
import { shortPlace, tr } from '../src/i18n';
import { colors, size, space, type, useWide } from '../src/theme';
import { EmptyState, Input } from '../src/ui/components';
import { Dim, Note, Pad, Page } from '../src/ui/Page';

type CountRow = { id: string; name: string; location: string; available: number | null; loaned: number; stock_unit?: string };
type Stocktake = { location: { name: string; path: string }; items: CountRow[]; updated: string[]; missing: string[] };

export default function StocktakeScreen() {
  const { location: asked } = useLocalSearchParams<{ location?: string }>();
  const client = useQueryClient();
  const wide = useWide();
  const sync = useSyncStatus();
  const online = sync.mode === 'online';
  const [place, setPlace] = useState<LocationValue>({ roomId: null, containerId: null, label: '' });
  const location = asked ?? place.containerId ?? place.roomId ?? undefined;
  const queryKey = ['stocktake', location, sync.version] as const;
  const query = useQuery({ queryKey, enabled: online && Boolean(location), queryFn: () => uiCall<Stocktake>('home_stocktake', { location }) });
  const [values, setValues] = useState<Record<string, string>>({});
  const entered = Object.entries(values).filter(([, value]) => value.trim());
  const good = (value: string) => /^\d+(?:[.,]\d+)?$/.test(value.trim()) && Number.isFinite(Number(value.replace(',', '.')));
  const valid = entered.length > 0 && entered.every(([, value]) => good(value));
  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const counts = Object.fromEntries(entered.map(([id, value]) => [id, Number(value.replace(',', '.'))]));
      return uiCall<Stocktake>('home_stocktake', { location, counts });
    },
    onSuccess: async (result) => {
      client.setQueryData(queryKey, result);
      setValues({});
      await refreshFromServer().catch(() => undefined);
    },
  });
  const done = save.data;
  const items = query.data?.items ?? [];
  const changed = done?.updated.length ?? 0, gone = done?.missing.length ?? 0;
  return (
    <Page title={tr('Recontar', 'Count')} count={query.data?.location.name} back
      tools={[items.length > 0 && { label: save.isPending ? tr('Guardando…', 'Saving…') : entered.length ? tr(`Guardar (${entered.length})`, `Save (${entered.length})`) : tr('Guardar', 'Save'), icon: 'checkmark', primary: true, disabled: !valid || save.isPending, onPress: () => save.mutate() }]}>
      {done ? <Note>{[changed ? (changed === 1 ? tr('1 objeto corregido.', '1 item corrected.') : tr(`${changed} objetos corregidos.`, `${changed} items corrected.`)) : gone ? '' : tr('Todo coincide con lo apuntado.', 'Everything matches the record.'),
        gone ? (gone === 1 ? tr('1 objeto ya no está aquí.', '1 item is no longer here.') : tr(`${gone} objetos ya no están aquí.`, `${gone} items are no longer here.`)) : ''].filter(Boolean).join(' ')}</Note> : null}
      {save.isError ? <Note error>{tr('No se ha podido guardar el recuento.', 'The count could not be saved.')}</Note> : null}
      {!online ? <Note>{tr('El recuento se guarda en el ordenador: enciéndelo para hacerlo.', 'The count is saved on the computer: turn it on to do it.')}</Note>
        : !location ? <Pad><Dim>{tr('Elige qué habitación o mueble vas a recontar.', 'Choose which room or piece of furniture you are going to count.')}</Dim><LocationPicker value={place} onChange={setPlace} roomOptionLabel={tr('Toda la habitación', 'The whole room')} /></Pad>
        : query.isError ? <Note error action={tr('Reintentar', 'Retry')} onAction={() => void query.refetch()}>{tr('No se ha podido cargar el recuento.', 'The count could not be loaded.')}</Note>
        : query.isPending ? <Note>{tr('Cargando…', 'Loading…')}</Note>
        : !items.length ? <EmptyState title={tr('Aquí no hay nada apuntado', 'Nothing is recorded here')} />
        : <>
          <Pad><Dim>{tr('Escribe lo que cuentes. Lo que dejes en blanco se queda como está y lo prestado se suma solo.', 'Write what you count. Whatever you leave blank stays as it is and items on loan are added for you.')}</Dim></Pad>
          {items.map((x) => {
            const value = values[x.id] ?? '';
            const recorded = `${x.available ?? tr('sin dato', 'unknown')}${x.stock_unit ? ` ${x.stock_unit}` : ''}`;
            return (
              <View key={x.id} style={styles.row} {...thing('item', x.id, x.name)}>
                <View style={wide ? styles.wide : styles.name}>
                  <Text style={[styles.title, wide && { flex: 1 }]} numberOfLines={1}>{x.name}</Text>
                  <Text style={[styles.dim, wide && { flex: 1 }]} numberOfLines={1}>{shortPlace(x.location)}</Text>
                </View>
                <Text style={[styles.dim, styles.recorded]}>{x.loaned ? tr(`${recorded}, ${x.loaned} fuera`, `${recorded}, ${x.loaned} out`) : recorded}</Text>
                <Input accessibilityLabel={tr(`Unidades contadas de ${x.name}`, `Counted units of ${x.name}`)} keyboardType="decimal-pad" placeholder={x.available?.toString()} value={value}
                  style={[styles.count, !!value.trim() && !good(value) && { color: colors.danger }]} editable={!save.isPending}
                  onChangeText={(text) => { if (done || save.isError) save.reset(); setValues((previous) => ({ ...previous, [x.id]: text })); }} />
              </View>
            );
          })}
        </>}
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), minHeight: size.row, paddingHorizontal: space(3), paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: colors.border },
  wide: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space(3) },
  name: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '500' },
  dim: { color: colors.textDim, fontSize: type.f1 },
  recorded: { minWidth: 70, textAlign: 'right' },
  count: { width: 76, textAlign: 'center' },
});
