// Los gestos de la familia (Espacio, Ctrl K, bandeja, arrastrar: /api/family/gestures.js) con lo que esta casa sabe hacer:
// abrir sus cosas sin recargar, buscar objetos y sitios, y mover un objeto soltándolo encima de una habitación o un mueble.
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { getServerSync } from '../db/serverSync';
import { useData } from '../db/provider';
import type { ID } from '../db/types';
import { tr } from '../i18n';
import { setTheme, themeName } from '../theme';
import { useToast } from '../ui/ToastProvider';
import { useItemActions } from './ItemActionsSheet';

type Kind = 'item' | 'room' | 'container' | 'task' | 'kit' | 'loan';
interface Thing { uri: string; kind: string; id: string; title: string }
interface Gestures { actions?: unknown[]; ctrlK?: boolean; open?: (x: Thing) => boolean; provide?: (name: string, search: (text: string) => Promise<unknown[]>) => void; dragData?: (e: DragEvent) => { uri: string; title: string }[]; palette?: (o: { things: Thing[] }) => void }
declare global { interface Window { hoardGestures?: Gestures } }

const data = (value: object): object => ({ dataSet: value });
/** Dice que una fila es una cosa de la familia; `more` son otras marcas suyas (las de las propuestas). */
export const thing = (kind: Kind, id: ID, title: string, more?: object): object =>
  data({ ...((more as { dataSet?: object } | undefined)?.dataSet ?? {}), hoardThing: `hoard://homehoard/${kind}/${encodeURIComponent(id)}`, hoardTitle: title });
/** Un sitio donde se puede soltar un objeto para guardarlo ahí. */
export const dropOn = (kind: 'room' | 'container', id: ID): object => ({ homeDrop: `${kind}:${id}`, hoardOwnDrop: '' });

const PATHS: Record<string, (id: string) => string> = { item: (id) => `/item/${id}`, room: (id) => `/room/${id}`, container: (id) => `/container/${id}`, task: (id) => `/maintenance?task=${id}`, kit: (id) => `/kits?kit=${id}`, loan: () => '/loans', delivery: (id) => `/deliveries?receipt=${id}`, home: () => '/' };

export function useHouseGestures(): void {
  const router = useRouter();
  const store = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const actions = useItemActions();
  const live = useRef({ router, store, qc, toast, actions });
  live.current = { router, store, qc, toast, actions };

  // El enrutador deja a veces una marca suya en la dirección al abrir algo desde fuera de una pantalla: no es parte del enlace.
  const path = usePathname();
  useEffect(() => {
    const clean = setTimeout(() => {   // la dirección se escribe después de cambiar de pantalla
      const at = new URL(window.location.href);
      if (!at.searchParams.has('__EXPO_ROUTER_key')) return;
      at.searchParams.delete('__EXPO_ROUTER_key');
      window.history.replaceState(window.history.state, '', at);
    }, 300);
    return () => clearTimeout(clean);
  }, [path]);

  useEffect(() => {
    const go = (path: string) => live.current.router.push(path as never);
    const one = (kind: string) => (all: Thing[]) => all.length === 1 && all[0].kind === kind;
    const none = (all: Thing[]) => !all.length;
    const nav: [string, string][] = [['/', tr('Casa', 'Home')], ['/plan', tr('Plano', 'Plan')], ['/search', tr('Buscar', 'Search')], ['/maintenance', tr('Mantenimiento', 'Maintenance')], ['/kits', 'Kits'], ['/loans', tr('Préstamos', 'Loans')],
      ['/restock', tr('Reposición', 'Restock')], ['/deliveries', tr('Recepciones', 'Deliveries')], ['/warranties', tr('Garantías', 'Warranties')], ['/settings', tr('Ajustes', 'Settings')]];
    const g: Gestures = window.hoardGestures = Object.assign(window.hoardGestures ?? {}, {
      ctrlK: true,
      open: (x: Thing) => { const path = PATHS[x.kind]; if (!path) return false; go(path(encodeURIComponent(x.id))); return true; },
      actions: [
        { id: 'quick', title: tr('Mover o cambiar la cantidad', 'Move or change the quantity'), icon: 'go', when: one('item'), run: ([x]: Thing[]) => live.current.actions.open(x.id) },
        { id: 'lend', title: tr('Prestar', 'Lend'), icon: 'person', when: one('item'), run: ([x]: Thing[]) => go(`/loans?item=${encodeURIComponent(x.id)}`) },
        { id: 'fav', title: tr('Marcar como favorito', 'Mark as favourite'), icon: 'save', when: (all: Thing[]) => all.length > 0 && all.every((x) => x.kind === 'item'),
          run: async (all: Thing[]) => { for (const x of all) await live.current.store.setItemFavorite(x.id, true); await live.current.qc.invalidateQueries(); live.current.toast(tr('Guardado en favoritos', 'Saved to favourites')); } },
        { id: 'here', title: tr('Guardar un objeto aquí', 'Add an item here'), icon: 'plus', when: (all: Thing[]) => one('room')(all) || one('container')(all),
          run: async ([x]: Thing[]) => { const box = x.kind === 'container' ? await live.current.store.getContainer(x.id) : null; go(x.kind === 'room' ? `/add?roomId=${x.id}` : `/add?roomId=${box?.room_id ?? ''}&containerId=${x.id}`); } },
        { id: 'new', title: tr('Guardar un objeto', 'Add an item'), icon: 'plus', when: none, run: () => go('/add') },
        { id: 'scan', title: tr('Escanear una etiqueta', 'Scan a label'), icon: 'eye', when: none, run: () => go('/scan') },
        ...nav.map(([path, title]) => ({ id: `go${path}`, title, icon: 'go', when: none, run: () => go(path) })),
        { id: 'collections', title: tr('Colecciones', 'Collections'), icon: 'go', when: none, run: () => window.location.assign(`${getServerSync()?.status.base || ''}/colecciones`) },
        { id: 'theme', title: tr('Cambiar entre claro y oscuro', 'Switch between light and dark'), icon: 'moon', when: none, run: () => { setTheme(themeName === 'dark' ? 'light' : 'dark'); } },
      ],
    });
    const provide = () => {
      g.provide?.('house', async (text) => {
        if (!text || text.trim().length < 2) return [];
        const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        const [items, rooms] = await Promise.all([live.current.store.searchItems(text), live.current.store.listAllRooms()]);
        return [
          ...rooms.filter((x) => plain(x.room.name).includes(plain(text.trim()))).slice(0, 4).map((x) => ({ group: tr('Sitios', 'Places'), title: x.room.name, detail: x.label === x.room.name ? '' : x.label, icon: 'go', always: true, run: () => go(`/room/${x.room.id}`) })),
          ...items.slice(0, 8).map((x) => ({ group: tr('Objetos', 'Items'), title: x.name, detail: x.containerName ? `${x.roomName} › ${x.containerName}` : x.roomName, icon: 'ok', always: true, run: () => go(`/item/${x.id}`) })),
        ];
      });
    };
    provide();
    document.addEventListener('hoard-gestures', provide);

    const zone = (e: DragEvent) => ([...(e.dataTransfer?.types ?? [])].includes('application/x-hoard-thing') ? (e.target as Element | null)?.closest?.<HTMLElement>('[data-home-drop]') ?? null : null);
    let lit: HTMLElement | null = null;
    const light = (node: HTMLElement | null) => { if (lit === node) return; if (lit) delete lit.dataset.over; lit = node; if (node) node.dataset.over = ''; };
    const over = (e: DragEvent) => { const node = zone(e); light(node); if (node) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      const node = zone(e);
      light(null);
      if (!node) return;
      e.preventDefault();
      const [kind, id] = node.dataset.homeDrop!.split(':');
      const things = (window.hoardGestures?.dragData?.(e) ?? []).filter((x) => x.uri?.startsWith('hoard://homehoard/item/')).map((x) => ({ id: decodeURIComponent(x.uri.split('/')[4]), title: x.title }));
      if (!things.length) return;
      const { store: s, qc: q, toast: say } = live.current;
      const box = kind === 'container' ? await s.getContainer(id) : null;
      const room = kind === 'room' ? await s.getRoom(id) : null;
      if (!box && !room) return;
      const before = await Promise.all(things.map((x) => s.getItem(x.id)));
      const to = { room_id: box ? box.room_id : id, container_id: box ? id : null };
      const moving = before.filter((x) => x && (x.room_id !== to.room_id || (x.container_id ?? null) !== to.container_id));
      if (!moving.length) return;
      for (const x of moving) await s.updateItem(x!.id, to);
      await q.invalidateQueries();
      const names = moving.map((x) => x!.name).join(', ');
      say(tr(`${names}: ahora en ${(box ?? room)!.name}`, `${names}: now in ${(box ?? room)!.name}`), { actionLabel: tr('Deshacer', 'Undo'), onAction: async () => {
        for (const x of moving) await s.updateItem(x!.id, { room_id: x!.room_id, container_id: x!.container_id ?? null });
        await q.invalidateQueries();
      } });
    };
    const end = () => light(null);
    document.addEventListener('dragover', over); document.addEventListener('drop', drop); document.addEventListener('dragend', end);
    // La propuesta llega a un cambio de otra cosa con «Siguiente»: se abre su página.
    const reach = (e: Event) => {
      const uri: string = (e as CustomEvent).detail?.change?.uri ?? '';
      const [, , app, kind, id] = uri.split('/');
      if (app !== 'homehoard' || !PATHS[kind] || document.querySelector(`[data-proposal-mark][data-proposal-uri="${CSS.escape(uri)}"], [data-proposal-mark][aria-current="true"]`)) return;
      const path = PATHS[kind](id);
      if (window.location.pathname !== path.split('?')[0]) go(path);
    };
    document.addEventListener('hoard-proposal-select', reach);
    return () => {
      document.removeEventListener('hoard-gestures', provide); document.removeEventListener('hoard-proposal-select', reach);
      document.removeEventListener('dragover', over); document.removeEventListener('drop', drop); document.removeEventListener('dragend', end);
    };
  }, []);
}
