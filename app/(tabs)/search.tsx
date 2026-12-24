import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { newId } from '../../src/db/ids';
import { moveSelectedItems } from '../../src/db/bulkMove';
import { useData } from '../../src/db/provider';
import type { ID, ItemWithLocation } from '../../src/db/types';
import { useSyncStatus } from '../../src/db/useSync';
import { FamilyArrival } from '../../src/features/FamilyArrival';
import { useItemActions } from '../../src/features/ItemActionsSheet';
import { LocationPicker, type LocationValue } from '../../src/features/LocationPicker';
import { listSavedSearches, type SavedSearch } from '../../src/features/savedSearches';
import { flushLocal, refreshFromServer, uiCall } from '../../src/features/serverApi';
import { colors, radius, space } from '../../src/theme';
import { Button, Chip, EmptyState, Fab, Input } from '../../src/ui/components';
import { ItemRow } from '../../src/ui/ItemRow';
import { useToast } from '../../src/ui/ToastProvider';

const EMPTY_LOCATION: LocationValue = { roomId: null, containerId: null, label: '' };

const EMPTY_RESULTS: ItemWithLocation[] = [];

const searchText = {
  es: {
    select: 'Mover varios objetos',
    search: 'Nombre, etiqueta o ubicación',
    clear: 'Limpiar búsqueda',
    clearScope: 'Buscar en toda la casa',
    savedSearches: 'Búsquedas guardadas',
    saveSearch: 'Guardar búsqueda',
    searchName: 'Nombre de la búsqueda',
    save: 'Guardar',
    removeSearch: 'Quitar búsqueda',
    missingSearch: 'Esta búsqueda guardada ya no está disponible.',
    savedSearch: 'Búsqueda guardada',
    savedLoadError: 'No se han podido cargar las búsquedas guardadas.',
    savedWriteError: 'No se ha podido guardar el cambio.',
    scan: 'Escanear etiqueta QR',
    favorites: 'Favoritos',
    recent: 'Recientes',
    showRecent: 'Ver favoritos y recientes',
    showAll: 'Ver todos los objetos',
    all: 'Todos los objetos',
    one: '1 objeto',
    loaned: 'prestados',
    many: 'objetos',
    loading: 'Buscando objetos…',
    error: 'No se ha podido completar la búsqueda',
    retry: 'Reintentar',
    empty: 'Tu inventario está vacío',
    emptyHint: 'Añade tu primer objeto con el botón ＋ y aparecerá aquí.',
    noMatches: 'Sin resultados',
    noMatchesHint: 'Prueba otro término o quita algún filtro.',
    cancel: 'Cancelar',
    moving: 'Moviendo…',
    open: 'Ver destino',
    selected: (count: number) => count === 1 ? '1 objeto seleccionado' : `${count} objetos seleccionados`,
    moved: (count: number) => count === 1 ? '1 objeto movido' : `${count} objetos movidos`,
    failed: (count: number) => `Quedan ${count} sin mover. Elige el destino para reintentar.`,
  },
  en: {
    select: 'Move multiple items',
    search: 'Name, tag or location',
    clear: 'Clear search',
    clearScope: 'Search the whole home',
    savedSearches: 'Saved searches',
    saveSearch: 'Save search',
    searchName: 'Search name',
    save: 'Save',
    removeSearch: 'Remove search',
    missingSearch: 'This saved search is no longer available.',
    savedSearch: 'Search saved',
    savedLoadError: 'Saved searches could not be loaded.',
    savedWriteError: 'The change could not be saved.',
    scan: 'Scan QR label',
    favorites: 'Favorites',
    recent: 'Recent',
    showRecent: 'Show favorites and recent items',
    showAll: 'View all items',
    all: 'All items',
    one: '1 item',
    loaned: 'on loan',
    many: 'items',
    loading: 'Looking for items…',
    error: 'The search could not be completed',
    retry: 'Retry',
    empty: 'Your inventory is empty',
    emptyHint: 'Add your first item with the add button and it will appear here.',
    noMatches: 'No results',
    noMatchesHint: 'Try a different search or remove a filter.',
    cancel: 'Cancel',
    moving: 'Moving…',
    open: 'View destination',
    selected: (count: number) => count === 1 ? '1 item selected' : `${count} items selected`,
    moved: (count: number) => count === 1 ? '1 item moved' : `${count} items moved`,
    failed: (count: number) => `${count} still to move. Choose the destination to retry.`,
  },
};

type Row =
  | { type: 'header'; key: string; title: string }
  | { type: 'item'; key: string; item: ItemWithLocation };

export default function BuscarScreen() {
  const data = useData();
  const router = useRouter();
  const actions = useItemActions();
  const client = useQueryClient();
  const toast = useToast();
  const language = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('en') ? 'en' : 'es';
  const text = searchText[language];
  const { scope: routeScope, kind: routeKind, saved, from } =
    useLocalSearchParams<{ scope?: ID; kind?: 'room' | 'container'; saved?: ID; from?: string }>();
  const sync = useSyncStatus();
  const savedQuery = useQuery({ queryKey: ['savedSearches', sync.version], enabled: sync.mode === 'online',
    queryFn: listSavedSearches, placeholderData: previous => previous });
  const savedSearch = savedQuery.data?.searches.find(row => row.id === saved);
  const appliedSearch = useRef<string | null>(null);
  const [savedScope, setSavedScope] = useState<Pick<SavedSearch, 'scope' | 'kind'> | null>(null);
  const scope = routeScope || savedScope?.scope || undefined;
  const kind = routeKind || savedScope?.kind || undefined;
  const [draft, setDraft] = useState<{ id: ID; name: string } | null>(null);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<ID[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [selection, setSelection] = useState<Set<ID> | null>(null);
  const [pendingCount, setPendingCount] = useState(0);

  const saveSearch = useMutation({
    mutationFn: (args: Record<string, unknown>) => uiCall('home_saved_searches', args),
    onSuccess: async (_, args) => {
      if (args.action === 'save') {
        setDraft(null);
        toast(text.savedSearch);
      } else if (args.search === saved) {
        router.setParams({ saved: '', from: '' });
      }
      await client.invalidateQueries({ queryKey: ['savedSearches'] });
    },
  });

  function applySearch(row: SavedSearch) {
    setInput(row.query);
    setQuery(row.query);
    setSelectedTags(row.tags);
    setSavedScope(row);
    setSelection(null);
    setPendingCount(0);
  }

  useEffect(() => {
    if (!saved) appliedSearch.current = null;
    if (savedSearch && appliedSearch.current !== savedSearch.id) {
      appliedSearch.current = savedSearch.id;
      applySearch(savedSearch);
    }
  }, [saved, savedSearch]);

  const move = useMutation({
    mutationFn: async ({ ids, roomId, containerId }: { ids: ID[]; roomId: ID; containerId: ID | null }) => {
      if (sync.mode !== 'online') return moveSelectedItems(data, ids, roomId, containerId);
      await flushLocal();
      const result = await uiCall<{ moved: ID[]; failed: ID[] }>('home_move_items', { items: ids, location: containerId ?? roomId });
      await refreshFromServer().catch(() => undefined);
      return result;
    },
    onError: (_, { ids }) => setPendingCount(ids.length),
    onSuccess: async ({ moved, failed }, { roomId, containerId }) => {
      setSelection(failed.length ? new Set(failed) : null);
      setPendingCount(failed.length);
      if (moved.length) {
        const destination = containerId ? `/container/${encodeURIComponent(containerId)}` : `/room/${encodeURIComponent(roomId)}`;
        toast(text.moved(moved.length), { actionLabel: text.open, onAction: () => router.push(destination) });
        await client.invalidateQueries();
      }
    },
  });

  function selectItem(id: ID) {
    if (move.isPending) return;
    setPendingCount(0);
    setSelection((selected) => {
      if (!selected) return selected;
      const next = new Set(selected);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function chooseDestination({ roomId, containerId }: LocationValue) {
    if (selection?.size && roomId && !move.isPending) {
      move.mutate({ ids: [...selection], roomId, containerId });
    }
  }

  // Debounce ligero: la búsqueda es local, pero evita renders por tecla.
  useEffect(() => {
    const t = setTimeout(() => setQuery(input), 120);
    return () => clearTimeout(t);
  }, [input]);

  useEffect(() => {
    if (!routeScope || saved) return;
    setSavedScope(null);
    setSelection(new Set());
    setInput('');
    setQuery('');
    setSelectedTags([]);
    setPendingCount(0);
  }, [routeScope, routeKind, saved]);

  const place = useQuery<{ name: string } | null>({
    queryKey: ['searchPlace', kind, scope],
    enabled: Boolean(scope),
    queryFn: () => kind === 'container' ? data.getContainer(scope!) : data.getRoom(scope!),
  });

  const browsing = !scope && !query.trim() && selectedTags.length === 0;

  const stock = useQuery({
    queryKey: ['loans', 'availability'],
    enabled: sync.mode === 'online',
    queryFn: () => uiCall<{ loaned: Record<ID, number> }>('home_loans', { action: 'availability' }),
  });

  function itemSubtitle(row: ItemWithLocation, path?: string) {
    const location = path ?? (row.containerName ? [row.roomName, row.containerName].join(' › ') : row.roomName);
    const loaned = stock.data?.loaned[row.id];
    return loaned ? [loaned + ' ' + text.loaned, location].filter(Boolean).join(' · ') : location;
  }

  const tagsQ = useQuery({ queryKey: ['tags'], queryFn: () => data.listTags() });
  const resultsQ = useQuery({
    queryKey: ['search', query, selectedTags, scope, kind],
    queryFn: async () => {
      const results = await data.searchItems(query, selectedTags);
      if (!scope) return results;
      if (kind === 'room') return results.filter(item => item.room_id === scope);
      const contents = new Set((await data.listItemsInContainerDeep(scope)).map(item => item.id));
      return results.filter(item => contents.has(item.id));
    },
  });
  const favoritesQ = useQuery({
    queryKey: ['favorites'],
    queryFn: () => data.listFavoriteItems(),
    enabled: browsing,
  });
  const recentsQ = useQuery({
    queryKey: ['recent'],
    queryFn: () => data.listRecentItems(8),
    enabled: browsing,
  });

  const toggleTag = (id: ID) =>
    setSelectedTags((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));

  const results = resultsQ.data ?? EMPTY_RESULTS;
  const pathsQ = useQuery({
    queryKey: ['searchPaths', results.slice(0, 60).map((item) => item.id).join(',')],
    queryFn: async () => Object.fromEntries(await Promise.all(results.slice(0, 60).map(async (item) => {
      const path = await data.getItemPath(item.id);
      return [item.id, path.map((segment) => segment.name).join(' › ')];
    }))),
    enabled: results.length > 0,
  });

  // En modo exploración: Favoritos → Recientes → Todo. Buscando: solo resultados.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (browsing) {
      const favs = favoritesQ.data ?? [];
      const favIds = new Set(favs.map((item) => item.id));
      const recents = (recentsQ.data ?? []).filter((item) => !favIds.has(item.id));
      if (favs.length && !showAll) {
        out.push({ type: 'header', key: 'h-fav', title: text.favorites });
        for (const it of favs) out.push({ type: 'item', key: `f-${it.id}`, item: it });
      }
      if (recents.length && !showAll) {
        out.push({ type: 'header', key: 'h-rec', title: text.recent });
        for (const it of recents) out.push({ type: 'item', key: `r-${it.id}`, item: it });
      }
      if (results.length && (showAll || (!favs.length && !recents.length))) {
        out.push({ type: 'header', key: 'h-all', title: `${text.all} (${results.length})` });
        for (const it of results) out.push({ type: 'item', key: `a-${it.id}`, item: it });
      }
    } else {
      for (const it of results) out.push({ type: 'item', key: it.id, item: it });
    }
    return out;
  }, [browsing, favoritesQ.data, recentsQ.data, results, showAll, text]);

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <FamilyArrival active={from === 'hoard' && Boolean(savedSearch)} title={savedSearch?.name ?? text.savedSearches}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={colors.textDim} />
          <TextInputLike value={input} onChangeText={setInput} label={text.search} />
          {input ? (
            <Pressable accessibilityRole="button" accessibilityLabel={text.clear} onPress={() => setInput('')} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={colors.textDim} />
            </Pressable>
          ) : null}
        </View>
        </FamilyArrival>
        <Pressable onPress={() => router.push('/scan')} accessibilityRole="button" accessibilityLabel={text.scan} style={{ alignSelf: 'flex-end', paddingVertical: space(2) }}>
          <Text style={{ color: colors.accent, fontWeight: '700' }}>{text.scan}</Text>
        </Pressable>
        {browsing && results.length > 0 ? <Pressable onPress={() => setShowAll((value) => !value)} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: space(2) }}><Text style={{ color: colors.accent, fontWeight: '700' }}>{showAll ? text.showRecent : `${text.showAll} (${results.length})`}</Text></Pressable> : null}
        {tagsQ.data && tagsQ.data.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {tagsQ.data.map((tag) => (
              <Chip key={tag.id} label={tag.name} color={tag.color} selected={selectedTags.includes(tag.id)} onPress={() => toggleTag(tag.id)} />
            ))}
          </ScrollView>
        ) : null}
        {scope ? (
          <View style={styles.selectionBar}>
            <Text style={styles.count}>{place.data?.name}</Text>
            <Pressable accessibilityRole="button" disabled={move.isPending} onPress={() => {
              router.setParams({ scope: '', kind: '', saved: '', from: '' });
              setSavedScope(null);
              setSelection(null);
              setPendingCount(0);
            }} style={styles.toolbarAction}>
              <Text style={styles.toolbarLabel}>{text.clearScope}</Text>
            </Pressable>
          </View>
        ) : null}
        {sync.mode === 'online' && !selection ? (
          <View style={styles.savedPanel}>
            {savedQuery.data?.searches.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
                {savedQuery.data.searches.map(row => (
                  <View key={row.id} style={styles.savedRow}>
                    <Pressable accessibilityRole="button" onPress={() => {
                      router.setParams({ saved: row.id, from: '', scope: '', kind: '' });
                      applySearch(row);
                    }} style={styles.toolbarAction}>
                      <Text style={styles.toolbarLabel}>{row.name}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={text.removeSearch + ' ' + row.name}
                      disabled={saveSearch.isPending} onPress={() => saveSearch.mutate({ action: 'remove', search: row.id })}
                      style={styles.savedRemove}>
                      <Ionicons name="close-outline" size={18} color={colors.textDim} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : null}
            {savedQuery.isError ? (
              <View style={styles.selectionBar}>
                <Text accessibilityRole="alert" style={styles.moveError}>{text.savedLoadError}</Text>
                <Button label={text.retry} variant="ghost" onPress={() => void savedQuery.refetch()} />
              </View>
            ) : saved && savedQuery.isSuccess && !savedSearch ? (
              <Text style={styles.moveError}>{text.missingSearch}</Text>
            ) : null}
            {draft ? (
              <View style={styles.savedForm}>
                <Input accessibilityLabel={text.searchName} placeholder={text.searchName} value={draft.name}
                  onChangeText={name => setDraft({ ...draft, name })} style={styles.savedInput} />
                <Button label={text.save} disabled={!draft.name.trim() || saveSearch.isPending}
                  onPress={() => saveSearch.mutate({ action: 'save', search: draft.id, name: draft.name, query: input, tags: selectedTags, scope })} />
                <Button label={text.cancel} variant="ghost" disabled={saveSearch.isPending} onPress={() => {
                  saveSearch.reset();
                  setDraft(null);
                }} />
              </View>
            ) : input.trim() || selectedTags.length || scope ? (
              <Pressable accessibilityRole="button" style={styles.toolbarAction}
                onPress={() => setDraft({ id: newId(), name: input.trim() || place.data?.name || '' })}>
                <Text style={styles.toolbarLabel}>{text.saveSearch}</Text>
              </Pressable>
            ) : null}
            {saveSearch.isError ? <Text accessibilityRole="alert" style={styles.moveError}>{text.savedWriteError}</Text> : null}
          </View>
        ) : null}
        {selection ? (
          <View style={styles.selection}>
            <View style={styles.selectionBar}>
              <Text style={styles.count} accessibilityLiveRegion="polite">
                {move.isPending ? text.moving : text.selected(selection.size)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={move.isPending}
                onPress={() => { setSelection(null); setPendingCount(0); }}
                style={styles.toolbarAction}
              >
                <Text style={styles.toolbarLabel}>{text.cancel}</Text>
              </Pressable>
            </View>
            {pendingCount > 0 && !move.isPending ? (
              <Text accessibilityLiveRegion="polite" style={styles.moveError}>{text.failed(pendingCount)}</Text>
            ) : null}
            {selection.size > 0 && !move.isPending ? (
              <LocationPicker value={EMPTY_LOCATION} onChange={chooseDestination} language={language} />
            ) : null}
          </View>
        ) : results.length > 0 ? (
          <Pressable accessibilityRole="button" onPress={() => setSelection(new Set())} style={styles.toolbarAction}>
            <Text style={styles.toolbarLabel}>{text.select}</Text>
          </Pressable>
        ) : null}
        {!browsing && results.length > 0 ? (
          <Text style={styles.count}>
            {results.length === 1 ? text.one : `${results.length} ${text.many}`}
          </Text>
        ) : null}
      </View>

      {resultsQ.isPending ? (
        <EmptyState icon="search-outline" title={text.loading} />
      ) : resultsQ.isError ? (
        <View style={styles.searchError}>
          <Text style={styles.moveError} accessibilityLiveRegion="polite">{text.error}</Text>
          <Pressable accessibilityRole="button" onPress={() => void resultsQ.refetch()} style={styles.toolbarAction}>
            <Text style={styles.toolbarLabel}>{text.retry}</Text>
          </Pressable>
        </View>
      ) : rows.length === 0 ? (
        browsing ? (
          <EmptyState
            icon="cube-outline"
            title={text.empty}
            subtitle={text.emptyHint}
          />
        ) : (
          <EmptyState icon="search-outline" title={text.noMatches} subtitle={text.noMatchesHint} />
        )
      ) : (
        <FlashList
          data={rows}
          extraData={[selection, stock.data, pathsQ.data]}
          estimatedItemSize={72}
          keyExtractor={(r) => r.key}
          getItemType={(r) => r.type}
          contentContainerStyle={{ padding: space(4), paddingBottom: space(38) }}
          ItemSeparatorComponent={() => <View style={{ height: space(2) }} />}
          renderItem={({ item: row }) =>
            row.type === 'header' ? (
              <Text style={styles.section}>{row.title}</Text>
            ) : (
              <ItemRow
                id={row.item.id}
                title={row.item.name}
                subtitle={itemSubtitle(row.item, pathsQ.data?.[row.item.id])}
                quantity={row.item.quantity}
                tags={row.item.tags}
                photoUri={row.item.photo_uri}
                favorite={row.item.favorite === 1}
                selected={selection?.has(row.item.id)}
                onPress={() => selection ? selectItem(row.item.id) : router.push(`/item/${row.item.id}`)}
                onLongPress={selection ? undefined : () => actions.open(row.item.id)}
                onMore={selection ? undefined : () => actions.open(row.item.id)}
              />
            )
          }
        />
      )}

      {selection ? null : <Fab onPress={() => router.push('/add')} />}
    </View>
  );
}

// Input embebido en la caja de búsqueda (con icono y botón de limpiar).
function TextInputLike({ value, onChangeText, label }: { value: string; onChangeText: (s: string) => void; label: string }) {
  return (
    <TextInput
      placeholder={label}
      accessibilityLabel={label}
      placeholderTextColor={colors.textDim}
      value={value}
      onChangeText={onChangeText}
      autoCorrect={false}
      style={styles.searchInput}
    />
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: space(4), paddingTop: space(3), gap: space(1) },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(2),
    backgroundColor: colors.surface2,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: space(3),
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: space(3) },
  savedPanel: { gap: space(1) },
  savedRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface2, paddingHorizontal: space(2), borderRadius: radius.md },
  savedRemove: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  savedForm: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  savedInput: { flexGrow: 1, flexBasis: 180, minWidth: 0 },
  filters: { gap: space(2), paddingVertical: space(2) },
  searchError: { padding: space(4) },
  selection: { gap: space(1), paddingBottom: space(2) },
  selectionBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  toolbarAction: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44 },
  toolbarLabel: { color: colors.accent, fontWeight: '700' },
  moveError: { color: colors.danger, paddingBottom: space(2) },
  count: { color: colors.textDim, fontSize: 12, fontWeight: '600', marginTop: space(1) },
  section: {
    color: colors.textDim,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: space(3),
    marginBottom: space(1),
  },
});
