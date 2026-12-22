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
import { ItemQuick, useItemActions } from '../../src/features/ItemActionsSheet';
import { LocationPicker, type LocationValue } from '../../src/features/LocationPicker';
import { listSavedSearches, type SavedSearch } from '../../src/features/savedSearches';
import { flushLocal, refreshFromServer, uiCall } from '../../src/features/serverApi';
import { tr } from '../../src/i18n';
import { colors, radius, size, space, type, useWide, web } from '../../src/theme';
import { Button, Chip, EmptyState, IconButton, Input } from '../../src/ui/components';
import { ListTitle, Page } from '../../src/ui/Page';
import { thing } from '../../src/features/houseGestures';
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
    loaned: (n: number) => (n === 1 ? '1 prestado' : `${n} prestados`),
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
    favorites: 'Favourites',
    recent: 'Recent',
    showRecent: 'Show favorites and recent items',
    showAll: 'View all items',
    all: 'All items',
    one: '1 item',
    loaned: (n: number) => `${n} on loan`,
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
    return loaned ? [text.loaned(loaned), location].filter(Boolean).join(', ') : location;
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
  const roomsQ = useQuery({ queryKey: ['allRooms'], queryFn: () => data.listAllRooms() });
  const homesQ = useQuery({ queryKey: ['homes'], queryFn: () => data.listHomes() });
  const manyHomes = (homesQ.data?.length ?? 1) > 1;
  const manyFloors = new Set(roomsQ.data?.map((x) => x.room.floor_id)).size > 1;
  const pathsQ = useQuery({
    queryKey: ['searchPaths', manyHomes, manyFloors, results.slice(0, 60).map((item) => item.id).join(',')],
    queryFn: async () => Object.fromEntries(await Promise.all(results.slice(0, 60).map(async (item) => {
      const path = await data.getItemPath(item.id);
      return [item.id, path.filter((x) => x.kind === 'room' || x.kind === 'container' || (x.kind === 'floor' ? manyFloors : manyHomes)).map((x) => x.name).join(' › ')];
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

  const wide = useWide();
  const [chosen, setChosen] = useState<ID | null>(null);
  const picked = results.some((x) => x.id === chosen) ? chosen : null;
  const saving = Boolean(input.trim() || selectedTags.length || scope);
  const startMoving = () => { setPendingCount(0); setSelection(new Set()); };

  return (
    <Page title={place.data?.name && scope ? place.data.name : tr('Objetos', 'Items')} count={resultsQ.data ? results.length : null} scroll={false}
      search={<View style={[styles.searchBox, wide && { width: 300 }]}>
        <TextInputLike value={input} onChangeText={setInput} label={text.search} />
        {input ? <IconButton icon="close" label={text.clear} onPress={() => setInput('')} /> : null}
      </View>}
      tools={[
        { label: wide ? tr('Guardar un objeto', 'Add an item') : tr('Objeto', 'Item'), icon: 'add', primary: true, onPress: () => router.push('/add') },
        !selection && results.length > 0 && { label: text.select, icon: 'checkbox-outline', onPress: startMoving },
        { label: text.scan, menu: true, onPress: () => router.push('/scan') },
        sync.mode === 'online' && saving && { label: text.saveSearch, menu: true, onPress: () => setDraft({ id: newId(), name: input.trim() || place.data?.name || '' }) },
        browsing && results.length > 0 && { label: showAll ? text.showRecent : text.showAll, menu: true, onPress: () => setShowAll((value) => !value) },
      ]}
      inspector={wide && picked && !selection ? <ItemQuick key={picked} itemId={picked} onGone={() => setChosen(null)} /> : undefined}>
      <FamilyArrival active={from === 'hoard' && Boolean(savedSearch)} title={savedSearch?.name ?? text.savedSearches}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterBar} contentContainerStyle={styles.filters}>
          {scope ? <Button small variant="ghost" label={text.clearScope} disabled={move.isPending} onPress={() => {
            router.setParams({ scope: '', kind: '', saved: '', from: '' });
            setSavedScope(null); setSelection(null); setPendingCount(0);
          }} /> : null}
          {(tagsQ.data ?? []).map((tag) => <Chip key={tag.id} label={tag.name} color={tag.color} selected={selectedTags.includes(tag.id)} onPress={() => toggleTag(tag.id)} />)}
          {sync.mode === 'online' && !selection ? (savedQuery.data?.searches ?? []).map((row) => (
            <View key={row.id} style={styles.savedRow}>
              <Chip label={row.name} selected={saved === row.id} onPress={() => { router.setParams({ saved: row.id, from: '', scope: '', kind: '' }); applySearch(row); }} />
              <IconButton icon="close" label={`${text.removeSearch} ${row.name}`} disabled={saveSearch.isPending} onPress={() => saveSearch.mutate({ action: 'remove', search: row.id })} />
            </View>
          )) : null}
        </ScrollView>
      </FamilyArrival>
      {savedQuery.isError && sync.mode === 'online' ? <View style={styles.bar}><Text accessibilityRole="alert" style={styles.moveError}>{text.savedLoadError}</Text><Button small label={text.retry} variant="ghost" onPress={() => void savedQuery.refetch()} /></View>
        : saved && savedQuery.isSuccess && !savedSearch ? <View style={styles.bar}><Text style={styles.moveError}>{text.missingSearch}</Text></View> : null}
      {draft ? (
        <View style={styles.bar}>
          <Input accessibilityLabel={text.searchName} placeholder={text.searchName} value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} style={styles.savedInput} />
          <Button label={text.save} disabled={!draft.name.trim() || saveSearch.isPending} onPress={() => saveSearch.mutate({ action: 'save', search: draft.id, name: draft.name, query: input, tags: selectedTags, scope })} />
          <Button label={text.cancel} variant="ghost" disabled={saveSearch.isPending} onPress={() => { saveSearch.reset(); setDraft(null); }} />
        </View>
      ) : null}
      {saveSearch.isError ? <View style={styles.bar}><Text accessibilityRole="alert" style={styles.moveError}>{text.savedWriteError}</Text></View> : null}
      {selection ? (
        <View style={[styles.bar, styles.lit]}>
          <Text style={styles.count} accessibilityLiveRegion="polite">{move.isPending ? text.moving : text.selected(selection.size)}</Text>
          {pendingCount > 0 && !move.isPending ? <Text accessibilityLiveRegion="polite" style={styles.moveError}>{text.failed(pendingCount)}</Text> : null}
          <View style={styles.savedInput}>{selection.size > 0 && !move.isPending ? <LocationPicker value={EMPTY_LOCATION} onChange={chooseDestination} language={language} /> : null}</View>
          <Button label={text.cancel} variant="ghost" disabled={move.isPending} onPress={() => { setSelection(null); setPendingCount(0); }} />
        </View>
      ) : null}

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
          extraData={[selection, stock.data, pathsQ.data, picked, wide]}
          estimatedItemSize={wide ? 32 : 54}
          keyExtractor={(r) => r.key}
          getItemType={(r) => r.type}
          contentContainerStyle={{ paddingBottom: 80 }}
          renderItem={({ item: row }) =>
            row.type === 'header' ? <ListTitle>{row.title}</ListTitle> : (
              <ItemRow
                mark={thing('item', row.item.id, row.item.name)}
                title={row.item.name}
                subtitle={itemSubtitle(row.item, pathsQ.data?.[row.item.id])}
                quantity={row.item.quantity}
                tags={row.item.tags}
                photoUri={row.item.photo_uri}
                favorite={row.item.favorite === 1}
                selected={selection?.has(row.item.id)}
                chosen={wide && !selection ? picked === row.item.id : undefined}
                onPress={() => (selection ? selectItem(row.item.id) : wide ? setChosen(row.item.id) : router.push(`/item/${row.item.id}`))}
                onOpen={selection ? undefined : () => router.push(`/item/${row.item.id}`)}
                onLongPress={selection ? undefined : () => actions.open(row.item.id)}
                onMore={selection || wide ? undefined : () => actions.open(row.item.id)}
              />
            )
          }
        />
      )}
    </Page>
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
  searchBox: { flexDirection: 'row', alignItems: 'center', height: size.control, backgroundColor: colors.sunken, borderRadius: radius.md, ...web({ boxShadow: 'inset 0 0 0 1px var(--hoard-linea), 0 1px 0 var(--hoard-linea-suave)' }) },
  searchInput: { flex: 1, minWidth: 0, height: '100%', color: colors.text, fontSize: type.f2, paddingHorizontal: 9, borderRadius: radius.md },
  filterBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: colors.border },
  filters: { gap: space(1.5), paddingHorizontal: space(3), paddingVertical: space(1.5), alignItems: 'center' },
  savedRow: { flexDirection: 'row', alignItems: 'center' },
  savedInput: { flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2), paddingHorizontal: space(3), paddingVertical: space(1.5), borderBottomWidth: 1, borderBottomColor: colors.border },
  lit: { backgroundColor: colors.litSoft },
  searchError: { padding: space(4) },
  toolbarAction: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: size.control },
  toolbarLabel: { color: colors.text, fontSize: type.f2, textDecorationLine: 'underline' },
  moveError: { color: colors.danger, fontSize: type.f2 },
  count: { color: colors.text, fontSize: type.f2 },
});
