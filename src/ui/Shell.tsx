// El armazón: en el ordenador, la barra de arriba y el lateral con las secciones y el árbol de la casa; en el teléfono, las cuatro
// secciones de diario abajo y el mismo lateral desde el botón de menú.
import { Ionicons } from './Icon';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useData } from '../db/provider';
import type { Container } from '../db/types';
import { useSyncStatus } from '../db/useSync';
import { dropOn, thing, useHouseGestures } from '../features/houseGestures';
import { tr } from '../i18n';
import { colors, radius, setTheme, size, space, themeName, type, useWide, web } from '../theme';
import { IconButton } from './components';
import { containerLineIcon, roomLineIcon } from './kinds';
import { ShellContext } from './Page';

type IconName = keyof typeof Ionicons.glyphMap;
const DAILY: [string, string, IconName][] = [['/', tr('Casa', 'Home'), 'home-outline'], ['/search', tr('Buscar', 'Search'), 'search-outline'], ['/plan', tr('Plano', 'Plan'), 'map-outline'], ['/maintenance', tr('Mantenimiento', 'Maintenance'), 'construct-outline']];
const REST: [string, string, IconName][] = [['/kits', tr('Kits y equipo', 'Kits and gear'), 'bag-handle-outline'], ['/loans', tr('Préstamos', 'Loans'), 'swap-horizontal-outline'], ['/restock', tr('Reposición', 'Restock'), 'basket-outline'],
  ['/deliveries', tr('Recepciones', 'Deliveries'), 'cube-outline'], ['/warranties', tr('Garantías', 'Warranties'), 'shield-checkmark-outline'], ['/colecciones', tr('Colecciones', 'Collections'), 'albums-outline'], ['/etiquetas', tr('Etiquetas', 'Labels'), 'qr-code-outline'], ['/settings', tr('Ajustes', 'Settings'), 'options-outline']];

function SideRow({ icon, label, count, on, onPress, depth = 0, open, onToggle, mark }: {
  icon: IconName; label: string; count?: number; on: boolean; onPress: () => void; depth?: number; open?: boolean; onToggle?: () => void; mark?: object;
}) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} style={[styles.side, { paddingLeft: 8 + depth * 14 }]} {...({ dataSet: { ...((mark as { dataSet?: object } | undefined)?.dataSet ?? {}), lookRow: '' }, 'aria-current': on ? 'page' : undefined } as object)}>
      <Ionicons name={icon} size={15} color={on ? colors.text : colors.textDim} />
      <Text style={[styles.sideText, on && { color: colors.text }]} numberOfLines={1}>{label}</Text>
      {count ? <Text style={[styles.count, on && { color: colors.textMid }]}>{count}</Text> : null}
      {onToggle ? (
        <Pressable accessibilityRole="button" accessibilityLabel={open ? tr(`Plegar ${label}`, `Collapse ${label}`) : tr(`Desplegar ${label}`, `Expand ${label}`)} onPress={(e) => { e.stopPropagation?.(); onToggle(); }} hitSlop={8} style={styles.toggle}>
          <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={12} color={on ? colors.textMid : colors.textDim} />
        </Pressable>
      ) : <View style={{ width: 4 }} />}
    </Pressable>
  );
}

/** Las habitaciones y sus muebles, con lo que guarda cada uno. Soltar un objeto encima lo guarda ahí. */
function HouseTree({ go, path }: { go: (path: string) => void; path: string }) {
  const data = useData();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const tree = useQuery({
    queryKey: ['houseTree'],
    queryFn: async () => {
      const rooms = await data.listAllRooms();
      const items = await data.searchItems('');
      const boxes = await Promise.all(rooms.map(async ({ room }) => {
        const all: Container[] = [];
        const walk = async (list: Container[]) => { for (const c of list) { all.push(c); await walk(await data.listChildContainers(c.id)); } };
        await walk(await data.listRootContainers(room.id));
        return all;
      }));
      return { rooms, boxes, items: items.map((x) => ({ room: x.room_id, box: x.container_id ?? null })) };
    },
  });
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    const add = (id: string) => out.set(id, (out.get(id) ?? 0) + 1);
    const parent = new Map((tree.data?.boxes ?? []).flat().map((c) => [c.id, c.parent_container_id ?? null]));
    for (const { room, box } of tree.data?.items ?? []) {
      add(room);
      const seen = new Set<string>();
      for (let at: string | null | undefined = box; at && !seen.has(at); at = parent.get(at)) { seen.add(at); add(at); }
    }
    return out;
  }, [tree.data]);
  const here = /^\/(room|container)\/([^/]+)/.exec(path)?.[2] ?? null;
  const roomOfHere = tree.data?.rooms.find((_, i) => tree.data.boxes[i].some((c) => c.id === here))?.room.id;
  useEffect(() => { if (roomOfHere) setOpen((x) => (x.has(roomOfHere) ? x : new Set(x).add(roomOfHere))); }, [roomOfHere]);
  if (!tree.data?.rooms.length) return null;
  const flip = (id: string) => setOpen((x) => { const next = new Set(x); if (!next.delete(id)) next.add(id); return next; });
  return (
    <View style={styles.tree}>
      <Text style={styles.groupTitle}>{tr('Habitaciones', 'Rooms')}</Text>
      {tree.data.rooms.map(({ room }, i) => {
        const boxes = tree.data.boxes[i];
        const branch = (parentId: string | null, depth: number): React.ReactNode => boxes.filter((c) => (c.parent_container_id ?? null) === parentId).map((c) => (
          <React.Fragment key={c.id}>
            <SideRow icon={containerLineIcon(c.kind)} label={c.name} count={counts.get(c.id)} on={here === c.id} depth={depth} onPress={() => go(`/container/${c.id}`)} mark={thing('container', c.id, c.name, { dataSet: dropOn('container', c.id) })} />
            {branch(c.id, depth + 1)}
          </React.Fragment>
        ));
        return (
          <React.Fragment key={room.id}>
            <SideRow icon={roomLineIcon(room.kind)} label={room.name} count={counts.get(room.id)} on={here === room.id} onPress={() => go(`/room/${room.id}`)}
              open={open.has(room.id)} onToggle={boxes.length ? () => flip(room.id) : undefined} mark={thing('room', room.id, room.name, { dataSet: dropOn('room', room.id) })} />
            {open.has(room.id) ? branch(null, 1) : null}
          </React.Fragment>
        );
      })}
    </View>
  );
}

function Side({ onGo }: { onGo?: () => void }) {
  const router = useRouter();
  const path = usePathname();
  const sync = useSyncStatus();
  const served = (to: string) => to === '/colecciones' || to === '/etiquetas';   // las sirve el ordenador, fuera de esta app: sin él no hay página que abrir
  const go = (to: string) => { onGo?.(); if (served(to)) window.location.assign(`${sync.base || ''}${to}`); else if (to !== path) router.push(to as never); };
  const on = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));
  return (
    <ScrollView contentContainerStyle={styles.sideList}>
      {[...DAILY, ...REST].filter(([to]) => !served(to) || (Platform.OS === 'web' && sync.mode === 'online')).map(([to, label, icon]) => <SideRow key={to} icon={icon} label={label} on={on(to)} onPress={() => go(to)} />)}
      <HouseTree go={go} path={path} />
    </ScrollView>
  );
}

function ThemeButton() {
  const [, paint] = useState(0);
  return <IconButton icon="contrast-outline" label={tr('Claro u oscuro', 'Light or dark')} onPress={() => { setTheme(themeName === 'dark' ? 'light' : 'dark'); paint((n) => n + 1); }} />;
}

function Where() {
  const sync = useSyncStatus();
  if (sync.mode === 'online' || sync.base === null) return null;
  return <Text style={styles.count}>{sync.mode === 'demo' ? tr('Casa de ejemplo, solo en este navegador', 'Example home, only in this browser') : sync.mode === 'connecting' ? tr('Conectando…', 'Connecting…') : tr('Sin conexión', 'Offline')}</Text>;
}

export function Shell({ children }: { children: React.ReactNode }) {
  useHouseGestures();
  const wide = useWide();
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const [menu, setMenu] = useState(false);
  const context = useMemo(() => ({ openMenu: () => setMenu(true) }), []);
  const find = () => {
    const palette = Platform.OS === 'web' ? (window as unknown as { hoardGestures?: { palette?: (o: object) => void } }).hoardGestures?.palette : undefined;
    if (palette) palette({ things: [] }); else router.push('/(tabs)/search');
  };
  return (
    <ShellContext.Provider value={context}>
      {wide ? (
        <View style={styles.top} {...({ dataSet: { lookPanel: '' } } as object)}>
          <Pressable accessibilityRole="link" onPress={() => router.push('/(tabs)')} style={styles.brand}><View style={styles.canal} /><Text style={styles.brandText} {...({ dataSet: { look: 'content' } } as object)}>Home</Text></Pressable>
          <Where />
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={find} style={styles.find} {...({ dataSet: { lookKey: '' } } as object)}>
            <Ionicons name="search-outline" size={14} color={colors.textDim} /><Text style={styles.findText}>{tr('Buscar u ordenar', 'Search or run')}</Text>{Platform.OS === 'web' ? <Text style={styles.count}>Ctrl K</Text> : null}
          </Pressable>
          <ThemeButton />
        </View>
      ) : null}
      <View style={styles.middle}>
        {wide ? <View style={styles.lateral} {...({ dataSet: { lookPanel: '' } } as object)}><Side /></View> : null}
        <View style={styles.content}>{children}</View>
      </View>
      {wide ? null : (
        <View style={[styles.tabs, { paddingBottom: insets.bottom }]} accessibilityRole="tablist">
          {DAILY.map(([to, label, icon]) => {
            const on = to === '/' ? path === '/' : path.startsWith(to);
            return (
              <Pressable key={to} accessibilityRole="tab" accessibilityState={{ selected: on }} style={styles.tab} onPress={() => router.navigate(to as never)}>
                <Ionicons name={icon} size={19} color={on ? colors.text : colors.textDim} /><Text style={[styles.tabText, on && { color: colors.text, fontWeight: '600' }]} numberOfLines={1}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <Modal visible={menu && !wide} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(10,10,10,0.42)' }]} accessibilityLabel={tr('Cerrar', 'Close')} onPress={() => setMenu(false)} />
        <View style={[styles.drawer, { paddingTop: insets.top }]}>
          <View style={styles.drawerHead}><View style={styles.brand}><View style={styles.canal} /><Text style={styles.brandText} {...({ dataSet: { look: 'content' } } as object)}>Home</Text></View><Where /><View style={{ flex: 1 }} /><ThemeButton /><IconButton icon="close" label={tr('Cerrar', 'Close')} onPress={() => setMenu(false)} /></View>
          <Side onGo={() => setMenu(false)} />
        </View>
      </Modal>
    </ShellContext.Provider>
  );
}

const styles = StyleSheet.create({
  top: { height: 40, flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(2.5), backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingHorizontal: 4 },
  canal: { width: 3, height: 13, borderRadius: 1, backgroundColor: '#c7a26a', ...web({ backgroundColor: 'var(--hoard-tono)' }) },
  brandText: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  find: { flexDirection: 'row', alignItems: 'center', gap: space(1.5), height: size.control, paddingHorizontal: 10, borderRadius: radius.md, backgroundColor: colors.key, ...web({ backgroundImage: 'linear-gradient(var(--hoard-tecla-alta), var(--hoard-tecla))', boxShadow: 'inset 0 1px 0 var(--hoard-filo), 0 0 0 1px var(--hoard-borde), var(--hoard-s1)' }) },
  findText: { color: colors.textMid, fontSize: type.f2, marginRight: space(2) },
  middle: { flex: 1, flexDirection: 'row', minHeight: 0 },
  lateral: { width: 216, backgroundColor: colors.surface, borderRightWidth: 1, borderRightColor: colors.line },
  content: { flex: 1, minWidth: 0 },
  sideList: { padding: 6, paddingBottom: space(10) },
  side: { flexDirection: 'row', alignItems: 'center', gap: space(2), height: size.control, paddingRight: 4, borderRadius: radius.md },
  sideText: { flex: 1, color: colors.textMid, fontSize: type.f2 },
  count: { color: colors.textDim, fontSize: type.f1 },
  toggle: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  tree: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8, paddingTop: 6 },
  groupTitle: { color: colors.textDim, fontSize: type.f1, paddingHorizontal: 8, height: 24, lineHeight: 24 },
  tabs: { flexDirection: 'row', backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabText: { color: colors.textDim, fontSize: type.f0 },
  drawer: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 300, maxWidth: '86%', backgroundColor: colors.surface },
  drawerHead: { flexDirection: 'row', alignItems: 'center', height: 52, paddingHorizontal: space(2), gap: space(2) },
});
