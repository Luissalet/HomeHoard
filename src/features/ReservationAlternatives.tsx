import { useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, space, type } from '../theme';
import { Button } from '../ui/components';
import type { LocationValue } from './LocationPicker';
import { formatRestockAmount } from './RestockOrders';
import { uiCall } from './serverApi';
import { stockRefId, type StockRef } from './stockHandoffs';

const text = {
  es: { show: 'Buscar material en otras ubicaciones', hide: 'Ocultar alternativas', loading: 'Buscando existencias…',
    empty: 'Ninguna habitación mejora los faltantes de esta reserva.', error: 'No se han podido consultar las existencias.',
    retry: 'Reintentar', covered: 'Todas las líneas cubiertas', use: 'Usar ubicación', missing: 'Líneas con faltantes',
    found: 'Material adicional' },
  en: { show: 'Find materials in other locations', hide: 'Hide alternatives', loading: 'Looking for stock…',
    empty: 'No room improves the stock coverage of this reservation.', error: 'Could not check the available stock.',
    retry: 'Retry', covered: 'All lines covered', use: 'Use location', missing: 'Lines still short',
    found: 'Additional stock' },
};
type Alternative = { place: StockRef; label: string; missing_lines: number;
  improved: { line_id: string; name: string; unit: string; missing: number; previous_missing: number }[] };

export function ReservationAlternatives({ collection, place, language, busy, onChoose }: {
  collection: string; place: StockRef; language: 'es' | 'en'; busy: boolean;
  onChoose: (location: LocationValue) => Promise<boolean>;
}) {
  const t = text[language];
  const [open, setOpen] = useState(false);
  const alternatives = useQuery({ queryKey: ['reservation-alternatives', collection, place.uri, place.revision], enabled: open,
    queryFn: () => uiCall<{ alternatives: Alternative[] }>('home_reservation_alternatives', { collection }) });
  return <View style={styles.group}>
    <Button label={open ? t.hide : t.show} variant="ghost" disabled={busy} onPress={() => setOpen(!open)} />
    {open ? alternatives.isPending ? <Text style={styles.detail} accessibilityLiveRegion="polite">{t.loading}</Text>
      : alternatives.isError ? <>
        <Text style={styles.error} accessibilityRole="alert">{t.error}</Text>
        <Button label={t.retry} variant="ghost" disabled={busy} onPress={() => void alternatives.refetch()} />
      </> : alternatives.data.alternatives.length ? alternatives.data.alternatives.map(entry => <View key={entry.place.uri} style={styles.group}>
        <Text style={styles.detail}>{entry.missing_lines ? `${t.missing} · ${entry.missing_lines}` : t.covered}</Text>
        {entry.improved.map((line, index) => <Text key={`${line.line_id}-${index}`} style={styles.detail}>
          {`${line.name} · ${t.found} ${formatRestockAmount(line.previous_missing - line.missing, line.unit, language)}`}
        </Text>)}
        <Button label={`${t.use} · ${entry.label}`} variant="ghost" disabled={busy} onPress={() => {
          void onChoose({ roomId: stockRefId(entry.place), containerId: null, label: entry.label }).then(changed => {
            if (changed) setOpen(false);
          });
        }} />
      </View>) : <Text style={styles.detail}>{t.empty}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: space(2), marginVertical: space(2) },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
