import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSyncStatus } from '../src/db/useSync';
import { formatDay, readDay, relativeDue } from '../src/features/dates';
import { thing } from '../src/features/houseGestures';
import { LocationPicker, type LocationValue } from '../src/features/LocationPicker';
import { listWarranties, type WarrantyQuery, type WarrantyRow, type WarrantyStatus } from '../src/features/warranties';
import { shortPlace, tr } from '../src/i18n';
import { space, useWide } from '../src/theme';
import { Button, EmptyState, Input, NavRow } from '../src/ui/components';
import { Field, Segmented } from '../src/ui/form';
import { Block, Datum, Dim, Note, Page, PhoneDetail } from '../src/ui/Page';

const STATES: { key: WarrantyStatus; label: string }[] = [
  { key: 'expiring', label: tr('Caducan pronto', 'Expiring soon') }, { key: 'active', label: tr('En vigor', 'In force') },
  { key: 'expired', label: tr('Vencidas', 'Expired') }, { key: 'unknown', label: tr('Sin fecha', 'No date') }, { key: 'all', label: tr('Todas', 'All') },
];
const EVERYWHERE: LocationValue = { roomId: null, containerId: null, label: '' };
const PAGE_SIZE = 20;
const SOURCE: Record<string, string> = { manual: tr('anotada a mano', 'written by hand'), kafka: tr('de los papeles de Kafka', 'from the papers in Kafka') };

export default function WarrantiesScreen() {
  const router = useRouter();
  const wide = useWide();
  const sync = useSyncStatus();
  const connected = sync.mode === 'online';
  const [days, setDays] = useState('90');
  const [asOf, setAsOf] = useState('');
  const [location, setLocation] = useState(EVERYWHERE);
  const [chosen, setChosen] = useState<string | null>(null);
  const [query, setQuery] = useState<WarrantyQuery>({ status: 'expiring', days: 90, offset: 0, limit: PAGE_SIZE });
  const result = useQuery({ queryKey: ['warranties', query, sync.version], enabled: connected, placeholderData: (previous) => previous, queryFn: () => listWarranties(query) });
  const page = connected ? result.data : undefined;
  const picked = page?.items.find((x) => x.item_id === chosen);
  const change = (next: Partial<WarrantyQuery>) => { setChosen(null); setQuery({ ...query, offset: 0, ...next }); };
  const place = (value: LocationValue) => { setLocation(value); change({ location: value.containerId || value.roomId || undefined }); };
  const daysOk = /^\d*$/.test(days.trim());
  const dayOk = readDay(asOf) !== undefined;
  const apply = () => { if (daysOk && dayOk) change({ days: days.trim() ? Number(days) : 90, as_of: asOf.trim() || undefined }); };
  const until = (x: WarrantyRow) => (x.warranty_until ? `${formatDay(x.warranty_until)} (${relativeDue(x.warranty_until, page?.as_of)})` : tr('sin fecha', 'no date'));
  const open = (id: string) => router.push(`/item/${id}`);
  const detail = picked ? (
    <Block title={picked.name}>
      <Datum label={tr('Garantía', 'Warranty')}>{until(picked)}</Datum>
      <Datum label={tr('Fecha', 'Date')}>{picked.warranty_until ? SOURCE[picked.source ?? ''] ?? picked.source ?? tr('sin origen apuntado', 'source not recorded') : null}</Datum>
      <Datum label={tr('Papel', 'Paper')}>{picked.warranty_ref}</Datum>
      <Datum label={tr('Marca', 'Brand')}>{[picked.brand, picked.model].filter(Boolean).join(' ')}</Datum>
      <Datum label={tr('Está en', 'It is in')}>{picked.location}</Datum>
      <Button label={tr('Abrir ficha', 'Open item')} variant="ghost" onPress={() => open(picked.item_id)} />
    </Block>
  ) : null;

  return (
    <Page title={tr('Garantías', 'Warranties')} count={page ? page.matched : null}
      search={<Segmented options={STATES} value={query.status} onChange={(status) => change({ status })} />}
      inspector={<>
        {wide ? detail : null}
        <Block title={tr('Filtrar', 'Filter')}>
          <Field label={tr('Sitio', 'Place')}>
            <LocationPicker value={location} onChange={place} roomOptionLabel={tr('Toda la habitación', 'The whole room')} />
          </Field>
          {location.roomId ? <Button small label={tr('Toda la casa', 'The whole home')} variant="ghost" onPress={() => place(EVERYWHERE)} /> : null}
          <View style={styles.fields}>
            <View style={styles.field}><Field label={tr('Días de margen', 'Days ahead')} error={daysOk ? null : tr('Pon un número', 'Enter a number')}>
              <Input accessibilityLabel={tr('Días de margen', 'Days ahead')} value={days} onChangeText={setDays} keyboardType="numeric" onBlur={apply} onSubmitEditing={apply} />
            </Field></View>
            <View style={styles.field}><Field label={tr('Contando desde', 'Counting from')} error={dayOk ? null : tr('Escríbela como 2027-01-31', 'Write it as 2027-01-31')}>
              <Input accessibilityLabel={tr('Contando desde', 'Counting from')} value={asOf} onChangeText={setAsOf} placeholder={tr('hoy', 'today')} autoCapitalize="none" onBlur={apply} onSubmitEditing={apply} />
            </Field></View>
          </View>
          {page ? <Dim>{tr(`${page.checked_items} objetos mirados, ${page.unknown_dates} sin fecha de garantía.`, `${page.checked_items} items checked, ${page.unknown_dates} with no warranty date.`)}</Dim> : null}
        </Block>
      </>}>
      {!connected ? <Note>{tr('Las garantías las consulta el ordenador: enciéndelo para verlas.', 'The computer looks up warranties: turn it on to see them.')}</Note>
        : result.error ? <Note error action={tr('Reintentar', 'Retry')} onAction={() => void result.refetch()}>{result.error.message}</Note>
        : !page ? <Note>{tr('Mirando las fichas…', 'Checking the items…')}</Note>
        : !page.items.length ? <EmptyState title={query.status === 'expiring' ? tr(`Ninguna caduca en ${page.days} días`, `None expires within ${page.days} days`) : tr('Ninguna', 'None')}
            subtitle={page.unknown_dates ? tr('Los objetos sin fecha están en «Sin fecha»: apúntala en su ficha o vincula la factura.', 'Items with no date are under “No date”: write it on the item or link the invoice.') : undefined} />
        : page.items.map((x) => (
          <NavRow key={x.item_id} title={x.name} about={wide ? shortPlace(x.location) : undefined} subtitle={until(x)} warn={x.status === 'expired'} selected={wide ? chosen === x.item_id : undefined}
            mark={thing('item', x.item_id, x.name)} onPress={() => setChosen(x.item_id)} onOpen={() => open(x.item_id)} />
        ))}
      {page && page.matched > PAGE_SIZE ? (
        <View style={styles.pages}>
          <Button small variant="ghost" label={tr('Anteriores', 'Previous')} disabled={!query.offset || result.isFetching} onPress={() => setQuery({ ...query, offset: Math.max(0, query.offset - PAGE_SIZE) })} />
          <Dim>{tr(`${query.offset + 1} a ${query.offset + page.items.length} de ${page.matched}`, `${query.offset + 1} to ${query.offset + page.items.length} of ${page.matched}`)}</Dim>
          <Button small variant="ghost" label={tr('Siguientes', 'Next')} disabled={page.next_offset === null || result.isFetching} onPress={() => setQuery({ ...query, offset: page.next_offset! })} />
        </View>
      ) : null}
      <PhoneDetail title={picked?.name ?? ''} open={!!picked} onClose={() => setChosen(null)}>{detail}</PhoneDetail>
    </Page>
  );
}

const styles = StyleSheet.create({
  fields: { flexDirection: 'row', gap: space(2) },
  field: { flex: 1, minWidth: 0 },
  pages: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3) },
});
