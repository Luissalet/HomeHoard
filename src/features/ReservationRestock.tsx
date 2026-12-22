import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { newId } from '../db/ids';
import { colors, space, type } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import { formatRestockAmount, type RestockOrder } from './RestockOrders';
import { flushLocal, uiCall } from './serverApi';
import type { HandoffResult } from './stockHandoffs';

const text = {
  es: { open: 'Pedir material que falta', orders: 'Pedidos de esta reserva', hide: 'Cerrar',
    label: 'Nombre del pedido', currency: 'Moneda', send: 'Crear seguimiento', sending: 'Enviando…',
    load: 'Comprobando material…', retry: 'Reintentar', failed: 'No se ha podido completar la operación.',
    stillNeeded: 'Por pedir', incoming: 'En camino', awaiting: 'Por confirmar', empty: 'No queda material por pedir.',
    changed: 'La selección ya está cubierta o el material ya está disponible.',
    outstanding: 'Por recibir', received: 'Recibido', unconfirmed: 'Sin seguimiento confirmado',
    waiting: 'El pedido está pendiente de confirmación. Puedes reintentarlo desde su ficha.' },
  en: { open: 'Order missing materials', orders: 'Orders for this reservation', hide: 'Close',
    label: 'Order name', currency: 'Currency', send: 'Create tracking', sending: 'Sending…',
    load: 'Checking materials…', retry: 'Retry', failed: 'The operation could not be completed.',
    stillNeeded: 'To order', incoming: 'Incoming', awaiting: 'Unconfirmed', empty: 'There are no materials left to order.',
    changed: 'The selected materials are already covered or available.',
    outstanding: 'To receive', received: 'Received', unconfirmed: 'Tracking unconfirmed',
    waiting: 'The order is awaiting confirmation. You can retry from the order.' },
};

type Supply = { items: { id: string; name: string; unit: string; on_order: number; unconfirmed: number; to_order: number }[];
  orders: RestockOrder[] };

export function ReservationRestock({ collection, name, finished, hasShortages, version, language }: {
  collection: string; name: string; finished: boolean; hasShortages: boolean; version: number | null; language: 'es' | 'en';
}) {
  const t = text[language], router = useRouter(), client = useQueryClient();
  const [form, setForm] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [label, setLabel] = useState(name);
  const [currency, setCurrency] = useState('EUR');
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const supply = useQuery({ queryKey: ['reservation-restock', collection, version], placeholderData: previous => previous,
    queryFn: () => uiCall<Supply>('home_reservation_restock', { collection }) });
  const items = supply.data?.items ?? [];
  const orders = supply.data?.orders ?? [];
  const selected = selection ?? items.filter(line => line.to_order).map(line => line.id);
  const send = useMutation({
    mutationFn: async () => {
      await flushLocal();
      const request = { collection, items: selected.filter(id => items.some(line => line.id === id && line.to_order)),
        order_ref: label.trim(), currency: currency.trim() };
      const key = JSON.stringify(request);
      if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
      return uiCall<HandoffResult<{ order_ref?: string }>>('home_track_restock', { ...request, request_id: attempt.current.id });
    },
    onSettled: async response => {
      if (response?.status === 'done' || response?.status === 'pending' || (response?.status === 'failed' && response.retryable)) {
        setForm(false);
      }
      void client.invalidateQueries({ queryKey: ['restock-orders'] });
      void client.invalidateQueries({ queryKey: ['restock'] });
      void client.invalidateQueries({ queryKey: ['stock-overview'] });
      await client.invalidateQueries({ queryKey: ['reservation-restock', collection] });
    },
  });
  const failure = send.data?.status === 'failed' ? send.data : undefined;
  const waiting = send.data?.status === 'pending' || failure?.retryable;
  const canOrder = selected.some(id => items.some(line => line.id === id && line.to_order));
  const measure = (amount: number, unit: string) => formatRestockAmount(amount, unit, language);
  if (!hasShortages && !items.length && !orders.length && !form && !waiting && !send.isError) return null;
  return <View style={styles.section}>
    {!finished && !form && (hasShortages || items.length > 0) ? <Button label={t.open} variant="ghost" onPress={() => {
      setSelection(null);
      setLabel(name);
      attempt.current = null;
      send.reset();
      setForm(true);
    }} /> : null}
    {!finished && form ? <View style={styles.section}>
      {supply.isPending ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.load}</Text> : supply.isError ? <>
        <Text accessibilityRole="alert" style={styles.error}>{t.failed}</Text>
        <Button label={t.retry} variant="ghost" onPress={() => void supply.refetch()} />
      </> : <>
        {items.map(line => {
          const picked = selected.includes(line.id);
          const state = [
            line.on_order ? `${t.incoming} ${measure(line.on_order, line.unit)}` : '',
            line.unconfirmed ? `${t.awaiting} ${measure(line.unconfirmed, line.unit)}` : '',
          ].filter(Boolean).join(' · ');
          const status = state ? ` · ${state}` : '';
          return line.to_order ? <Button key={line.id}
            label={`${picked ? '✓ ' : ''}${line.name} · ${t.stillNeeded} ${measure(line.to_order, line.unit)}${status}`}
            variant={picked ? 'primary' : 'ghost'} disabled={send.isPending}
            onPress={() => setSelection(picked ? selected.filter(id => id !== line.id) : [...selected, line.id])} />
            : <Text key={line.id} style={styles.detail}>{line.name}{status}</Text>;
        })}
        {items.some(line => line.to_order) ? <>
          <Input accessibilityLabel={t.label} placeholder={t.label} value={label} onChangeText={setLabel} editable={!send.isPending} />
          <Input accessibilityLabel={t.currency} value={currency} autoCapitalize="characters" onChangeText={setCurrency} editable={!send.isPending} />
          <Button label={send.isPending ? t.sending : t.send}
            disabled={!canOrder || !label.trim() || !currency.trim() || send.isPending} onPress={() => send.mutate()} />
        </> : <Text style={styles.detail}>{t.empty}</Text>}
      </>}
      <Button label={t.hide} variant="ghost" disabled={send.isPending} onPress={() => setForm(false)} />
    </View> : null}
    {waiting ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{t.waiting}</Text>
      : failure || send.isError ? <Text accessibilityRole="alert" style={styles.error}>
        {failure?.code === 'no_shortages' ? t.changed : t.failed}
      </Text> : null}
    {orders.length ? <>
      <Text accessibilityRole="header" style={styles.title}>{t.orders}</Text>
      {orders.map(order => <NavRow key={order.id} icon="receipt-outline" title={order.label} subtitle={t[order.state]}
        onPress={() => router.navigate({ pathname: '/restock', params: { order: order.id } })} />)}
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: space(2), marginVertical: space(2) },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  detail: { color: colors.textDim, fontSize: type.f2 },
  error: { color: colors.danger, fontSize: type.f2 },
});
