import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { colors, space } from '../theme';
import { Button } from '../ui/components';
import { receiptLineIndex, stockDeliveries, stockRefId, stockRefLink } from './stockHandoffs';

export function ItemDeliveryContext({ item, receipt, line, english }: { item: string; receipt: string; line?: string; english: boolean }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const sync = useSyncStatus();
  const query = useQuery({ queryKey: ['item-delivery', item, receipt, sync.version], enabled: sync.mode === 'online',
    queryFn: () => stockDeliveries({ item, receipt }) });
  const delivery = query.data?.deliveries[0];
  const index = receiptLineIndex(line);
  const requested = index === undefined ? undefined : delivery?.response.details.applied[index];
  const matching = requested && stockRefId(requested.item) === item ? requested : undefined;
  const amount = index !== undefined && matching ? delivery?.adjustments?.[index] ?? matching.quantity : undefined;
  const reference = index !== undefined && matching ? delivery?.line_refs[index] : undefined;
  const link = reference && stockRefLink(reference);
  const copy = async () => {
    if (!link) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        return;
      }
    } catch { /* Leave a selectable reference available. */ }
    setShowLink(true);
  };
  return <View style={styles.card}>
    {delivery ? <>
      <Text style={styles.heading}>{english ? 'Delivery' : 'Recepción'} · {delivery.label}</Text>
      {amount !== undefined && matching ? <Text style={styles.detail}>{english ? 'Quantity received' : 'Cantidad recibida'} · {amount.toLocaleString(english ? 'en' : 'es', { maximumFractionDigits: 12 })} {matching.unit}</Text> : null}
    </> : sync.mode === 'online' && query.isPending ? <Text accessibilityLiveRegion="polite" style={styles.detail}>
      {english ? 'Loading the delivery…' : 'Cargando la recepción…'}
    </Text> : null}
    <Button label={english ? 'Open the delivery receipt' : 'Abrir el justificante de recepción'} variant="ghost"
      onPress={() => router.push({ pathname: '/deliveries', params: { receipt, ...(matching && line ? { line } : {}) } })} />
    {link ? <Button label={english ? 'Copy the receipt line link' : 'Copiar enlace a la línea del bulto'} variant="ghost" onPress={() => void copy()} /> : null}
    {copied ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{english ? 'Link copied.' : 'Enlace copiado.'}</Text> : null}
    {showLink && link ? <Text selectable style={styles.detail}>{link}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { gap: space(2), marginVertical: space(2), padding: space(3), borderWidth: 1, borderColor: colors.border, borderRadius: space(3) },
  heading: { color: colors.text, fontSize: 16, fontWeight: '700' },
  detail: { color: colors.textDim, fontSize: 14 },
});
