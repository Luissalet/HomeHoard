import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../../src/db/provider';
import { useSyncStatus } from '../../src/db/useSync';
import { FamilyRelated, FamilyRelatedJump } from '../../src/features/FamilyRelated';
import { ItemCardSection } from '../../src/features/ItemCardSection';
import { ItemForm, type ItemFormValues } from '../../src/features/ItemForm';
import { MaintenanceBlock } from '../../src/features/MaintenanceBlock';
import { PublishAppliance } from '../../src/features/PublishAppliance';
import { PapersSection } from '../../src/features/PapersSection';
import { placeUri, Proposals } from '../../src/features/Proposals';
import { printLabel } from '../../src/features/qrLabels';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { FamilyDetailState } from '../../src/features/FamilyDetailState';
import { english, tr } from '../../src/i18n';
import { colors, size, space, type } from '../../src/theme';
import { NavRow } from '../../src/ui/components';
import { Block, Page } from '../../src/ui/Page';
import { useToast } from '../../src/ui/ToastProvider';
import { purchaseReceipts } from '../../src/features/stockHandoffs';
import { ItemDeliveryContext } from '../../src/features/ItemDeliveryContext';

export default function ItemScreen() {
  const { id, from, delivery, line } = useLocalSearchParams<{ id: string; from?: string; delivery?: string; line?: string }>();
  const data = useData();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const sync = useSyncStatus();
  const [relatedCount, setRelatedCount] = React.useState<number | null>(null);
  React.useEffect(() => setRelatedCount(null), [id]);

  const q = useQuery({
    queryKey: ['item', id],
    queryFn: async () => {
      const item = await data.getItem(id);
      if (!item) return { item: null as null };
      const path = await data.getItemPath(id);
      const tags = await data.getItemTags(id);
      const crumbs = path.filter((s) => s.kind === 'room' || s.kind === 'container');
      const label = crumbs.map((s) => s.name).join(' › ');
      return { item, tags, label, crumbs };
    },
  });

  const reconciliations = useQuery({ queryKey: ['purchase-reconciliations', id],
    enabled: sync.mode === 'online' && !!q.data?.item,
    queryFn: () => purchaseReceipts(id) });
  const invalidate = () => qc.invalidateQueries();

  async function toggleFavorite() {
    const item = q.data?.item;
    if (!item) return;
    await data.setItemFavorite(id, item.favorite !== 1);
    invalidate();
  }

  async function remove() {
    const item = q.data?.item;
    if (!item) return;
    const name = item.name;
    await data.deleteItem(id);
    invalidate();
    router.canGoBack() ? router.back() : router.replace('/(tabs)');
    toast(tr(`${name}: eliminado`, `${name}: deleted`), {
      actionLabel: tr('Deshacer', 'Undo'),
      onAction: async () => {
        await data.restoreItem(id);
        invalidate();
      },
    });
  }

  if (q.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const item = q.data?.item;
  if (q.isError || !item) {
    return <FamilyDetailState back={() => router.replace('/(tabs)')}
      missingLabel={from === 'hoard' ? undefined : tr('Objeto no encontrado', 'Item not found')} retry={q.isError ? () => { void q.refetch(); } : undefined} />;
  }

  const tags = q.data!.tags ?? [];
  const label = q.data!.label ?? '';
  const crumbs = q.data!.crumbs ?? [];

  const go = (pathname: string, params: Record<string, string | undefined> = {}) => router.push({ pathname, params: { item: id, ...params } } as never);
  const online = sync.mode === 'online';
  return (
    <Page title={item.name} back above={<Proposals uri={placeUri('item', id)} />}
      tools={[
        { label: item.favorite === 1 ? tr('Favorito', 'Favourite') : tr('Marcar favorito', 'Mark as favourite'), icon: item.favorite === 1 ? 'star' : 'star-outline', onPress: () => { void toggleFavorite(); } },
        { label: tr('Prestar', 'Lend'), icon: 'swap-horizontal-outline', onPress: () => go('/loans') },
        { label: tr('Imprimir etiqueta QR', 'Print QR label'), menu: true, onPress: () => { void printLabel('item', id, item.name, label).catch((error) => toast(error instanceof Error ? error.message : tr('No se pudo imprimir la etiqueta.', 'The label could not be printed.'))); } },
        Platform.OS === 'web' && online && { label: tr('Ver en la casa 3D', 'Show in the 3D home'), menu: true, onPress: () => router.push(`/plan?vista=3d&objeto=${encodeURIComponent(id)}` as never) },
        null, { label: tr('Eliminar objeto', 'Delete item'), menu: true, danger: true, onPress: () => { void remove(); } },
      ]}
      inspector={<>
        <Block title={tr('Existencias', 'Stock')} extra={item.stock_unit ? `${item.quantity} ${item.stock_unit}` : undefined}>
          <NavRow title={tr('Por ubicación', 'By location')} onPress={() => go('/stock-locations')} />
          <NavRow title={tr('Existencias mínimas', 'Minimum stock')} onPress={() => go('/restock')} />
          <NavRow title={tr('Recibir existencias', 'Receive stock')} onPress={() => go('/deliveries', { receive: '1' })} />
          <NavRow title={tr('Recepciones', 'Deliveries')} onPress={() => go('/deliveries')} />
          <NavRow title={reconciliations.data?.reconciliations.length ? tr('Compras conciliadas', 'Purchase reconciliations') : tr('Conciliar compra', 'Reconcile purchase')} onPress={() => go('/purchase-reconciliation', { receipt: delivery, line })} />
          <NavRow title={tr('Préstamos y devoluciones', 'Loans and returns')} onPress={() => go('/loans')} />
        </Block>
        <Block><MaintenanceBlock target={{ kind: 'item', id, name: item.name }} /></Block>
        <Block><FamilyRelated key={id} itemId={id} onCount={setRelatedCount} />{online ? <PublishAppliance itemId={id} /> : null}</Block>
      </>}>
      <View style={styles.sheet}>
        <FamilyArrival active={from === 'hoard'} title={item.name}>
          <View style={styles.crumbs}>
            {crumbs.map((s, i) => (
              <React.Fragment key={s.id}>
                {i > 0 ? <Text style={styles.sep}>›</Text> : null}
                <Pressable accessibilityRole="link" style={styles.crumb} onPress={() => router.push(s.kind === 'room' ? `/room/${s.id}` : `/container/${s.id}`)}><Text style={styles.crumbText}>{s.name}</Text></Pressable>
              </React.Fragment>
            ))}
            <View style={{ flex: 1 }} />
            <FamilyRelatedJump count={relatedCount} />
          </View>
        </FamilyArrival>
        {delivery ? <ItemDeliveryContext item={id} receipt={delivery} line={line} english={english} /> : null}
        <ItemForm itemId={id}
          initial={{ name: item.name, description: item.description, quantity: item.quantity, photoUri: item.photo_uri, favorite: item.favorite === 1, tagIds: tags.map((t) => t.id), location: { roomId: item.room_id, containerId: item.container_id, label } }}
          submitLabel={tr('Guardar cambios', 'Save changes')} saveWhenChanged
          onSubmit={async (_v: ItemFormValues, patch) => {
            if (Object.keys(patch).length) await data.updateItem(id, patch);
            invalidate();
          }}
          onSubmitted={() => toast(tr('Cambios guardados', 'Changes saved'))}
        />
        <ItemCardSection itemId={id} />
        <PapersSection itemId={id} itemName={item.name} />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  sheet: { width: '100%', maxWidth: 820, paddingHorizontal: space(4), paddingTop: space(2), gap: space(3) },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(1.5) },
  crumb: { minHeight: size.control, justifyContent: 'center' }, crumbText: { color: colors.textMid, fontSize: type.f2, textDecorationLine: 'underline', textDecorationColor: colors.textOff }, sep: { color: colors.textDim, fontSize: type.f2 },
});
