import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, space, type } from '../theme';
import { Button } from '../ui/components';
import { formatRestockAmount } from './RestockOrders';
import { uiCall } from './serverApi';
import type { StockRef } from './stockHandoffs';

const text = {
  es: { show: 'Recoger por habitación', hide: 'Ocultar habitaciones', pick: 'Marcar habitación como recogida',
    loading: 'Buscando material por recoger…', empty: 'No queda material reservado por recoger en las habitaciones.',
    error: 'No se ha podido cargar el material por habitación.', retry: 'Reintentar' },
  en: { show: 'Pick by room', hide: 'Hide rooms', pick: 'Mark room as picked',
    loading: 'Finding stock to pick…', empty: 'There is no reserved stock left to pick in the rooms.',
    error: 'Could not load stock by room.', retry: 'Retry' },
};
type Room = { room: StockRef; label: string;
  pending: { line_index: number; item: StockRef; name: string; unit: string; quantity: number }[] };

export function ReservationRooms({ collection, language, disabled, onPick }: {
  collection: string; language: 'es' | 'en'; disabled: boolean; onPick: (room: string) => Promise<boolean>;
}) {
  const t = text[language];
  const [open, setOpen] = useState(false);
  const query = useQuery({ queryKey: ['reservation-rooms', collection], enabled: open,
    queryFn: () => uiCall<{ rooms: Room[] }>('home_reservation_rooms', { collection }) });
  return <View style={styles.group}>
    <Button label={open ? t.hide : t.show} variant="ghost" disabled={disabled} onPress={() => setOpen(!open)} />
    {open ? query.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.loading}</Text> : query.isError ? <>
      <Text style={styles.error} accessibilityRole="alert">{t.error}</Text>
      <Button label={t.retry} variant="ghost" onPress={() => void query.refetch()} />
    </> : query.data.rooms.length ? query.data.rooms.map(room => <View key={room.room.uri} style={styles.section}>
      <Text style={styles.title}>{room.label}</Text>
      {room.pending.map(line => <Text key={`${line.line_index}:${line.item.uri}`} style={styles.detail}>
        {line.name} · {formatRestockAmount(line.quantity, line.unit, language)}
      </Text>)}
      <Button label={t.pick} variant="ghost" disabled={disabled} onPress={() => void onPick(room.room.uri)} />
    </View>) : <Text style={styles.detail}>{t.empty}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: space(2), marginVertical: space(2) },
  section: { gap: space(2), padding: space(2), borderColor: colors.border, borderWidth: 1, borderRadius: space(2) },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
