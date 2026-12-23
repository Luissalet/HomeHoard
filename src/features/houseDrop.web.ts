// Mover un objeto soltándolo encima de una habitación o un mueble, con deshacer. El arrastre lo ponen los gestos de la familia.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useData } from '../db/provider';
import { tr } from '../i18n';
import { colors } from '../theme';
import { useToast } from '../ui/ToastProvider';

declare global { interface Window { hoardGestures?: { dragData?: (e: DragEvent) => { uri: string; title: string }[] } } }

export function useHouseDrop(): void {
  const store = useData();
  const qc = useQueryClient();
  const toast = useToast();
  const live = useRef({ store, qc, toast });
  live.current = { store, qc, toast };

  useEffect(() => {
    const zone = (e: DragEvent) => ([...(e.dataTransfer?.types ?? [])].includes('application/x-hoard-thing') ? (e.target as Element | null)?.closest?.<HTMLElement>('[data-home-drop]') ?? null : null);
    let lit: HTMLElement | null = null;
    const light = (node: HTMLElement | null) => {
      if (lit === node) return;
      if (lit) lit.style.outline = '';
      lit = node;
      if (node) node.style.outline = `2px solid ${colors.accent}`;
    };
    const over = (e: DragEvent) => { const node = zone(e); light(node); if (node) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      const node = zone(e);
      light(null);
      if (!node) return;
      e.preventDefault();
      const [kind, id] = node.dataset.homeDrop!.split(':');
      const things = (window.hoardGestures?.dragData?.(e) ?? []).filter((x) => x.uri?.startsWith('hoard://homehoard/item/')).map((x) => decodeURIComponent(x.uri.split('/')[4]));
      if (!things.length) return;
      const { store: s, qc: q, toast: say } = live.current;
      const box = kind === 'container' ? await s.getContainer(id) : null;
      const room = kind === 'room' ? await s.getRoom(id) : null;
      const place = box ?? room;
      if (!place) return;
      const to = { room_id: box ? box.room_id : id, container_id: box ? id : null };
      const before = await Promise.all(things.map((x) => s.getItem(x)));
      const moving = before.flatMap((x) => (x && (x.room_id !== to.room_id || (x.container_id ?? null) !== to.container_id) ? [x] : []));
      if (!moving.length) return;
      for (const x of moving) await s.updateItem(x.id, to);
      await q.invalidateQueries();
      const names = moving.map((x) => x.name).join(', ');
      say(tr(`${names}: ahora en ${place.name}`, `${names}: now in ${place.name}`), { actionLabel: tr('Deshacer', 'Undo'), onAction: async () => {
        for (const x of moving) await s.updateItem(x.id, { room_id: x.room_id, container_id: x.container_id ?? null });
        await q.invalidateQueries();
      } });
    };
    const end = () => light(null);
    document.addEventListener('dragover', over); document.addEventListener('drop', drop); document.addEventListener('dragend', end);
    return () => { document.removeEventListener('dragover', over); document.removeEventListener('drop', drop); document.removeEventListener('dragend', end); };
  }, []);
}
