import { useMutation } from '@tanstack/react-query';
import React from 'react';
import { Text, View } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { colors, space } from '../theme';
import { Button } from '../ui/components';
import { flushLocal, uiCall } from './serverApi';

type Publication = { ok: boolean; uri: string; unlinked?: string[] };

const phrases = {
  es: { publish: 'Publicar aparato en la memoria central', pending: 'Publicando…', done: 'Aparato publicado.',
    partial: 'Aparato publicado. Quedan documentos por enlazar.', error: 'La memoria central no ha podido contestar.', retry: 'Reintentar' },
  en: { publish: 'Publish appliance to central memory', pending: 'Publishing…', done: 'Appliance published.',
    partial: 'Appliance published. Some documents still need to be linked.', error: 'The central memory could not answer.', retry: 'Retry' },
};

export function PublishAppliance({ itemId }: { itemId: string }) {
  const online = useSyncStatus().mode === 'online';
  const t = phrases[Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'en' : 'es'];
  const publish = useMutation({
    mutationFn: async () => {
      await flushLocal();
      return uiCall<Publication>('home_publish_appliance', { item: itemId });
    },
  });
  if (!online) return null;
  const failed = publish.isError || publish.data?.ok === false;
  const partial = !!publish.data?.unlinked?.length;
  return (
    <View style={{ gap: space(2) }}>
      <Button variant="ghost" disabled={publish.isPending} label={publish.isPending ? t.pending : failed || partial ? t.retry : t.publish} onPress={() => publish.mutate()} />
      {failed || publish.data ? (
        <Text accessibilityLiveRegion="polite" style={{ color: failed ? colors.danger : colors.textDim }}>
          {failed ? t.error : partial ? t.partial : t.done}
        </Text>
      ) : null}
    </View>
  );
}
