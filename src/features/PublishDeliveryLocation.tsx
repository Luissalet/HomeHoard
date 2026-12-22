import { useMutation } from '@tanstack/react-query';
import React from 'react';
import { Text, View } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { Button } from '../ui/components';
import { colors, space } from '../theme';
import { flushLocal, uiCall } from './serverApi';
import type { StockRef } from './stockHandoffs';

const messages = {
  es: { publish: 'Publicar ubicación para entregas', pending: 'Publicando…', done: 'Ubicación publicada en la memoria de la familia.',
    queued: 'La publicación está pendiente.', error: 'No se ha podido publicar la ubicación.', retry: 'Reintentar publicación', revision: 'Revisión' },
  en: { publish: 'Publish delivery location', pending: 'Publishing…', done: 'Location published in family memory.',
    queued: 'Publication is pending.', error: 'Could not publish the location.', retry: 'Retry publication', revision: 'Revision' },
};

export function PublishDeliveryLocation({ location }: { location: string }) {
  const online = useSyncStatus().mode === 'online';
  const t = messages[Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es'];
  const publish = useMutation({
    mutationFn: async () => {
      await flushLocal();
      return uiCall<{ ok: boolean; queued: boolean; ref: StockRef }>('home_publish_delivery_location', { location });
    },
  });
  if (!online) return null;
  const failed = publish.isError || publish.data?.ok === false;
  return <View style={{ gap: space(2) }}>
    <Button label={publish.isPending ? t.pending : failed ? t.retry : t.publish} variant="ghost" disabled={publish.isPending}
      onPress={() => publish.mutate()} />
    {publish.data?.queued ? <Text accessibilityLiveRegion="polite" style={{ color: colors.textDim }}>{t.queued}</Text> :
      failed ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{t.error}</Text> : publish.data?.ok ? <>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>{t.done}</Text>
      <Text selectable style={{ color: colors.textDim }}>{publish.data.ref.uri}</Text>
      <Text selectable style={{ color: colors.textDim }}>{t.revision} · {publish.data.ref.revision}</Text>
    </> : null}
  </View>;
}
