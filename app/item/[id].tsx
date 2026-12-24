import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useData } from '../../src/db/provider';
import { useSyncStatus } from '../../src/db/useSync';
import { FamilyRelated, FamilyRelatedJump } from '../../src/features/FamilyRelated';
import { ItemCardSection } from '../../src/features/ItemCardSection';
import { ItemForm, type ItemFormValues } from '../../src/features/ItemForm';
import { MaintenanceBlock } from '../../src/features/MaintenanceBlock';
import { PublishAppliance } from '../../src/features/PublishAppliance';
import { PapersSection } from '../../src/features/PapersSection';
import { printLabel } from '../../src/features/qrLabels';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { FamilyDetailState } from '../../src/features/FamilyDetailState';
import { colors, space } from '../../src/theme';
import { Button } from '../../src/ui/components';
import { useToast } from '../../src/ui/ToastProvider';
import { purchaseReceipts } from '../../src/features/stockHandoffs';
import { ItemDeliveryContext } from '../../src/features/ItemDeliveryContext';
import { Proposals } from '../../src/features/Proposals';

export default function ItemScreen() {
  const { id, from, delivery, line } = useLocalSearchParams<{ id: string; from?: string; delivery?: string; line?: string }>();
  const english = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en');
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
    toast(`"${name}" eliminado`, {
      actionLabel: 'Deshacer',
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
      missingLabel={from === 'hoard' ? undefined : 'Objeto no encontrado'} retry={q.isError ? () => { void q.refetch(); } : undefined} />;
  }

  const tags = q.data!.tags ?? [];
  const label = q.data!.label ?? '';
  const crumbs = q.data!.crumbs ?? [];

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={{ padding: space(5), paddingBottom: space(20) }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: item.name,
          headerLeft: () => <Pressable onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')} hitSlop={10} accessibilityLabel="Volver" style={{ marginRight: space(3) }}><Ionicons name="arrow-back" size={22} color={colors.text} /></Pressable>,
          headerRight: () => (
            <Pressable onPress={toggleFavorite} hitSlop={10} accessibilityLabel="Favorito">
              <Ionicons
                name={item.favorite === 1 ? 'star' : 'star-outline'}
                size={22}
                color={item.favorite === 1 ? colors.warn : colors.text}
              />
            </Pressable>
          ),
        }}
      />

      <Proposals uri={`hoard://homehoard/item/${encodeURIComponent(id)}`} />
      <FamilyArrival active={from === 'hoard'} title={item.name}>
        {/* Ruta clicable: toca para saltar a la habitación o al mueble */}
        <View style={styles.crumbs}>
          {crumbs.map((s, i) => (
            <View key={s.id} style={styles.crumbItem}>
              {i > 0 ? <Text style={styles.crumbSep}>›</Text> : null}
              <Pressable onPress={() => router.push(s.kind === 'room' ? `/room/${s.id}` : `/container/${s.id}`)}>
                <Text style={styles.crumbLink}>{s.name}</Text>
              </Pressable>
            </View>
          ))}
        </View>
        <FamilyRelatedJump count={relatedCount} />
      </FamilyArrival>

      {delivery ? <ItemDeliveryContext item={id} receipt={delivery} line={line} english={english} /> : null}
      {item.stock_unit ? <Text style={{ color: colors.textDim, marginBottom: space(2) }}>
        {english ? 'Stock recorded in' : 'Existencias registradas en'} {item.stock_unit}
      </Text> : null}
      <View style={{ marginBottom: space(3) }}>
        <Button label={english ? 'Stock by location' : 'Existencias por ubicación'} variant="ghost"
          onPress={() => router.push({ pathname: '/stock-locations', params: { item: id } })} />
      </View>
      <ItemForm
        initial={{
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          photoUri: item.photo_uri,
          favorite: item.favorite === 1,
          tagIds: tags.map((t) => t.id),
          location: { roomId: item.room_id, containerId: item.container_id, label },
        }}
        submitLabel="Guardar cambios"
        onSubmit={async (_v: ItemFormValues, patch) => {
          if (Object.keys(patch).length) await data.updateItem(id, patch);
          invalidate();
        }}
        onSubmitted={() => {
          router.canGoBack() ? router.back() : router.replace('/(tabs)');
          toast('Cambios guardados ✓');
        }}
      />

      <View style={{ marginTop: space(6), gap: space(4) }}>
        <Button label={english ? 'Item deliveries' : 'Recepciones del objeto'} variant="ghost"
          onPress={() => router.push({ pathname: '/deliveries', params: { item: id } })} />
        <Button label={english ? 'Receive stock' : 'Recibir existencias'} variant="ghost"
          onPress={() => router.push({ pathname: '/deliveries', params: { item: id, receive: '1' } })} />
        <Button label={reconciliations.data?.reconciliations.length
          ? (english ? 'Purchase reconciliations' : 'Compras conciliadas') : (english ? 'Reconcile purchase' : 'Conciliar compra')} variant="ghost"
          onPress={() => router.push({ pathname: '/purchase-reconciliation', params: { item: id, receipt: delivery, line } })} />
        <ItemCardSection itemId={id} />
        <PapersSection itemId={id} itemName={item.name} />
        <PublishAppliance itemId={id} />
        <Button
          label={Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'Loans and returns' : 'Préstamos y devoluciones'}
          variant="ghost"
          onPress={() => router.push({ pathname: '/loans', params: { item: id } })}
        />
        <Button
          label={Intl.DateTimeFormat().resolvedOptions().locale.startsWith('en') ? 'Minimum stock' : 'Existencias mínimas'}
          variant="ghost"
          onPress={() => router.push({ pathname: '/restock', params: { item: id } })}
        />
        <MaintenanceBlock target={{ kind: 'item', id, name: item.name }} />
      </View>

      {Platform.OS === 'web' && sync.mode === 'online' ? (
        <View style={{ marginTop: space(5) }}>
          <Button label="Ver en la casa 3D" variant="ghost" onPress={() => router.push(`/plan?vista=3d&objeto=${encodeURIComponent(id)}` as never)} />
        </View>
      ) : null}

      <View style={{ marginTop: space(5) }}>
        <Button label="Imprimir etiqueta QR" variant="ghost" onPress={() => {
          void printLabel('item', id, item.name, label).catch((error) =>
            toast(error instanceof Error ? error.message : 'No se pudo imprimir la etiqueta.')
          );
        }} />
      </View>

      <View style={{ marginTop: space(5) }}>
        <FamilyRelated key={id} itemId={id} onCount={setRelatedCount} />
      </View>

      <View style={{ marginTop: space(8) }}>
        <Button label="Eliminar objeto" variant="danger" onPress={remove} />
        <Text style={styles.hint}>Podrás deshacerlo justo después de eliminar.</Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(1.5), marginBottom: space(4) },
  crumbItem: { flexDirection: 'row', alignItems: 'center', gap: space(1.5) },
  crumbLink: { color: colors.accent, fontSize: 13, fontWeight: '600' },
  crumbSep: { color: colors.textDim, fontSize: 13 },
  hint: { color: colors.textDim, fontSize: 12, textAlign: 'center', marginTop: space(2) },
});
