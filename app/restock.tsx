import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useSyncStatus } from '../src/db/useSync';
import { flushLocal, uiCall } from '../src/features/serverApi';
import { formatRestockAmount, RestockOrders, type RestockRow } from '../src/features/RestockOrders';
import { thing } from '../src/features/houseGestures';
import { shortPlace, tr } from '../src/i18n';
import { useWide } from '../src/theme';
import { Button, EmptyState, Input, NavRow } from '../src/ui/components';
import { Field } from '../src/ui/form';
import { Datum, ListTitle, Note, Pad, Page } from '../src/ui/Page';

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
  const wide = useWide();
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
  const rows = query.data?.items ?? [];
  return (
    <Page title={row ? row.name : order ? tr('Pedido', 'Order') : t.title} count={row || order ? null : rows.length || null} back={!!(item || order)}>
      {!online ? <Note>{t.offline}</Note> : order ? <RestockOrders rows={[]} order={order} language={language} />
        : query.isPending ? <Note>{t.loading}</Note>
        : query.isError ? <Note error action={t.retry} onAction={() => void query.refetch()}>{t.error}</Note>
        : row ? (
          <Pad>
            <Datum label={t.amount}>{measure(row.available, row.unit)}</Datum>
            {row.on_order ? <Datum label={t.incoming}>{measure(row.on_order, row.unit)}</Datum> : null}
            {row.on_order ? <Datum label={t.toOrder}>{measure(row.to_order, row.unit)}</Datum> : null}
            <Field label={t.minimum} hint={t.hint}>
              <Input accessibilityLabel={t.minimum} value={minimum} onChangeText={(value) => { setMinimum(value); save.reset(); }} keyboardType="number-pad" style={{ width: 120 }} />
            </Field>
            <Button label={t.save} disabled={save.isPending || !/^\d+$/.test(minimum)} onPress={() => save.mutate()} />
            {save.isError ? <Note error>{t.error}</Note> : save.isSuccess ? <Note>{t.saved}</Note> : null}
          </Pad>
        ) : (
          <RestockOrders rows={rows} language={language}>
            {rows.length ? <ListTitle>{t.missing}</ListTitle> : null}
            {rows.length ? rows.map((x) => (
              <NavRow key={x.id} icon="cube-outline" title={x.name} about={wide ? shortPlace(x.location) : undefined} mark={thing('item', x.id, x.name)}
                subtitle={[x.missing === null ? t.unknown : tr(`${x.missing === 1 ? 'falta' : 'faltan'} ${measure(x.missing, x.unit)}`, `${measure(x.missing, x.unit)} short`),
                  x.on_order ? tr(`${measure(x.on_order, x.unit)} en camino`, `${measure(x.on_order, x.unit)} on the way`) : ''].filter(Boolean).join(', ')}
                onPress={() => router.push({ pathname: '/item/[id]', params: { id: x.id } })} />
            )) : <EmptyState title={t.empty} subtitle={tr('Pon un mínimo a lo que se gasta desde su ficha, en «Existencias mínimas», y aparecerá aquí cuando baje.', 'Set a minimum for what gets used up from its item, under “Minimum stock”, and it will show here when it runs low.')} />}
          </RestockOrders>
        )}
    </Page>
  );
}
