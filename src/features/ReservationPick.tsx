import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { colors, space } from '../theme';
import { Button, Input, NavRow } from '../ui/components';
import type { ReservationAllocation } from './packingKits';
import { stockRefId } from './stockHandoffs';

const labels = {
  es: { reserved: 'Apartado', picked: 'Recogido', mark: 'Marcar recogido', change: 'Anotar cantidad recogida',
    quantity: 'Cantidad recogida', save: 'Guardar cantidad', cancel: 'Cancelar' },
  en: { reserved: 'Set aside', picked: 'Picked', mark: 'Mark as picked', change: 'Record picked quantity',
    quantity: 'Picked quantity', save: 'Save quantity', cancel: 'Cancel' },
};

export function ReservationPick({ slot, allocated, picked, unit, english, busy, finished, onPick }: {
  slot: ReservationAllocation; allocated: number; picked: number; unit: string; english: boolean; busy: boolean; finished?: boolean;
  onPick: (quantity: number) => Promise<boolean>;
}) {
  const language = english ? 'en' : 'es';
  const t = labels[language];
  const [draft, setDraft] = useState<string | null>(null);
  const router = useRouter();
  const quantity = draft?.trim() ? Number(draft.replace(',', '.')) : NaN;
  const measure = (value: number) => `${value.toLocaleString(language, { maximumFractionDigits: 12 })} ${unit}`;
  return <View style={{ gap: space(2), paddingBottom: space(2) }}>
    <NavRow icon="cube-outline" title={slot.name} subtitle={slot.location}
      onPress={() => router.push({ pathname: '/item/[id]', params: { id: stockRefId(slot.item) } })} />
    <Text style={{ color: colors.textDim }}>{finished ? `${t.picked}: ${measure(picked)}` :
      `${t.reserved}: ${measure(allocated)}, ${t.picked.toLowerCase()}: ${measure(picked)}`}</Text>
    {finished ? null : draft === null ? <>
      {allocated > picked ? <Button label={t.mark} variant="ghost" disabled={busy} onPress={() => void onPick(allocated)} /> : null}
      <Button label={t.change} variant="ghost" disabled={busy} onPress={() => setDraft(String(picked))} />
    </> : <>
      <Input accessibilityLabel={t.quantity} value={draft} keyboardType="decimal-pad" editable={!busy} onChangeText={setDraft} />
      <Button label={t.save} disabled={busy || !Number.isFinite(quantity) || quantity < 0 || quantity > Math.max(allocated, picked)}
        onPress={() => { void onPick(quantity).then(saved => { if (saved) setDraft(null); }); }} />
      <Button label={t.cancel} variant="ghost" disabled={busy} onPress={() => setDraft(null)} />
    </>}
  </View>;
}
