import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../db/ids';
import { colors, space, type } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import { flushLocal, refreshFromServer, uiCall } from './serverApi';
import { stockRefId, type QuantityLine } from './stockHandoffs';

const messages = {
  es: { correct: 'Corregir cantidad', quantity: 'Cantidad recibida corregida', save: 'Guardar corrección', saving: 'Guardando…',
    cancel: 'Cancelar', original: 'Cantidad original', adjusted: 'Cantidad corregida', error: 'No se ha podido guardar la corrección.',
    paid: 'Conciliado en esta línea', insufficient: 'Disponible para descontar', missing: 'La ficha de existencias ya no está disponible.' },
  en: { correct: 'Correct quantity', quantity: 'Corrected quantity received', save: 'Save correction', saving: 'Saving…',
    cancel: 'Cancel', original: 'Original quantity', adjusted: 'Corrected quantity', error: 'Could not save the correction.',
    paid: 'Matched on this line', insufficient: 'Available to deduct', missing: 'The stock record is no longer available.' },
};

type Correction = { status: 'done' | 'item_missing' | 'unknown_stock' | 'failed' } | { status: 'insufficient'; movable: number };

export function DeliveryReceiptLine({ receipt, index, line, name, effective, focused, language, paid }: {
  receipt: string; index: number; line: QuantityLine; name: string; effective?: number; focused?: boolean; language: 'es' | 'en'; paid?: string;
}) {
  const t = messages[language];
  const [value, setValue] = useState<string | null>(null);
  const attempt = useRef<{ quantity: number; id: string } | null>(null);
  const router = useRouter(), client = useQueryClient();
  const quantity = value?.trim() ? Number(value.replace(',', '.')) : NaN;
  const item = stockRefId(line.item);
  const corrected = effective !== undefined && effective !== line.quantity;
  const received = effective ?? line.quantity;
  const measure = (amount: number) => `${amount.toLocaleString(language, { maximumFractionDigits: 12 })} ${line.unit}`;
  const save = useMutation({
    mutationFn: async () => {
      await flushLocal();
      if (attempt.current?.quantity !== quantity) attempt.current = { quantity, id: newId() };
      return uiCall<Correction>('home_correct_delivery_quantity', {
        receipt, line_index: index, quantity, request_id: attempt.current.id,
      });
    },
    onSuccess: async result => {
      if (result.status !== 'done') return;
      setValue(null);
      attempt.current = null;
      await refreshFromServer().catch(() => undefined);
      void client.invalidateQueries();
    },
  });
  const result = save.data;
  const problem = result?.status === 'insufficient' ? `${t.insufficient} · ${measure(result.movable)}`
    : result?.status === 'item_missing' ? t.missing : save.isError || (result && result.status !== 'done') ? t.error : null;
  return <View style={[styles.line, focused && styles.focused]}>
    <NavRow icon="cube-outline" title={name} subtitle={corrected ? `${t.adjusted} · ${measure(received)}` : measure(received)}
      onPress={() => router.push({ pathname: '/item/[id]', params: { id: item, delivery: receipt, line: String(index) } })} />
    {paid ? <Text style={styles.detail}>{t.paid} · {paid}</Text> : null}
    {corrected ? <Text style={styles.detail}>{t.original} · {measure(line.quantity)}</Text> : null}
    {value === null ? <Button label={t.correct} variant="ghost" onPress={() => { save.reset(); setValue(String(received)); }} /> : <>
      <Text style={styles.detail}>{t.quantity} · {line.unit}</Text>
      <Input accessibilityLabel={t.quantity} keyboardType="decimal-pad" value={value} editable={!save.isPending}
        onChangeText={next => { setValue(next); save.reset(); }} />
      <Button label={save.isPending ? t.saving : t.save} disabled={!Number.isFinite(quantity) || quantity < 0 || save.isPending} onPress={() => save.mutate()} />
      <Button label={t.cancel} disabled={save.isPending} variant="ghost" onPress={() => { setValue(null); save.reset(); }} />
      {problem ? <Text accessibilityRole="alert" style={styles.error}>{problem}</Text> : null}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  line: { gap: space(2), paddingBottom: space(3), borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  focused: { borderWidth: 1, borderColor: colors.accent, borderRadius: space(3), padding: space(2) },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
