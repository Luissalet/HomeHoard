// Las fotos de un sitio y lo que el ordenador ha visto en ellas (photo_look.py).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { english } from '../i18n';
import { serverCall, serverUrl } from './serverApi';

export interface LookThing { item?: string; name: string; pending?: boolean; quantity?: number; photo?: number; box?: [number, number, number, number] | null; cut?: boolean; seen?: number; had?: number; from?: string }
export interface Look {
  id: string; status: 'looking' | 'waiting' | 'done' | 'failed'; error: string; summary: string; photos: number; at: number; proposal: string; pending: number;
  added: LookThing[]; moved: LookThing[]; more: LookThing[]; same: LookThing[]; missing: LookThing[];
}
export type PlaceKind = 'room' | 'container';
const PATH = '/api/photo-looks';

export const startLook = (kind: PlaceKind, id: string, photos: string[], note: string) =>
  serverCall<{ look: Look }>(PATH, { place: `${kind}:${id}`, photos, note, lang: english ? 'en' : 'es' }, 120000);
export const lookAgain = (look: string) => serverCall(`${PATH}/${look}/again`, {});
export const forgetLook = (look: string) => serverCall(`${PATH}/${look}/forget`, {});
export const cropUrl = (item: string) => serverUrl(`${PATH}/crop/${item}`);

/** Los trozos de foto de lo nuevo: los corta la página si el ordenador no ha podido. */
async function cut(look: Look): Promise<boolean> {
  const crops: Record<string, string> = {};
  const wanted = look.added.filter((x) => x.item && x.pending && !x.cut && x.photo);
  for (const n of new Set(wanted.map((x) => x.photo!))) {
    const answer = await fetch(serverUrl(`${PATH}/${look.id}/photo/${n}`)).catch(() => null);
    if (!answer?.ok) continue;
    const picture = await createImageBitmap(await answer.blob(), { imageOrientation: 'from-image' }).catch(() => null);
    if (!picture) continue;
    for (const x of wanted.filter((w) => w.photo === n)) {
      const [l, t, r, b] = (x.box ?? [0, 0, 1000, 1000]).map((v) => v / 1000);
      const air = x.box ? 0.08 * Math.max(r - l, b - t) : 0;
      const left = Math.max(0, l - air) * picture.width, top = Math.max(0, t - air) * picture.height;
      const width = Math.min(1, r + air) * picture.width - left, height = Math.min(1, b + air) * picture.height - top;
      const k = Math.min(1, 900 / Math.max(width, height));
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) });
      canvas.getContext('2d')!.drawImage(picture, left, top, width, height, 0, 0, canvas.width, canvas.height);
      crops[x.item!] = canvas.toDataURL('image/jpeg', 0.86);
    }
    picture.close();
  }
  if (!Object.keys(crops).length) return false;
  await serverCall(`${PATH}/${look.id}/crops`, { crops });
  return true;
}

/** Las fotos de un sitio que aún dicen algo. Mientras el ordenador mira, se pregunta cada poco. */
export function useLooks(kind: PlaceKind, id: string | undefined): Look[] {
  const online = useSyncStatus().mode === 'online' && Platform.OS === 'web';
  const client = useQueryClient();
  const key = ['photoLooks', kind, id];
  const q = useQuery({ queryKey: key, enabled: online && !!id, retry: false, queryFn: async () => (await serverCall<{ looks: Look[] }>(`${PATH}?place=${kind}:${encodeURIComponent(id!)}`)).looks,
    refetchInterval: (query) => (query.state.data?.some((x) => x.status === 'looking') ? 1200 : query.state.data?.some((x) => x.status === 'waiting') ? 60000 : false) });
  const looks = online ? q.data ?? [] : [];
  const cutting = useRef(new Set<string>());
  useEffect(() => {
    for (const look of looks) {
      if (look.status !== 'done' || cutting.current.has(look.id) || !look.added.some((x) => x.pending && !x.cut)) continue;
      cutting.current.add(look.id);
      void cut(look).then((some) => { if (some) void client.invalidateQueries({ queryKey: key }); }).catch(() => undefined);
    }
  });
  // Lo propuesto llega a la página en cuanto hay respuesta, sin esperar a su próxima vuelta.
  const ready = looks.filter((x) => x.status === 'done' && x.proposal).map((x) => x.id).join();
  useEffect(() => {
    if (ready) (window as Window & { hoardProposals?: { store: (uri: string) => { refresh: () => void } } }).hoardProposals?.store(`hoard://homehoard/${kind}/${id}`).refresh();
  }, [ready, kind, id]);
  return looks;
}

/** Elegir fotos o hacerlas con la cámara del teléfono, reducidas a lo que hace falta para distinguir las cosas. */
export function pickPhotos(camera: boolean): Promise<string[]> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') return resolve([]);
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: !camera });
    if (camera) input.setAttribute('capture', 'environment');
    input.id = 'photo-look-input';
    input.hidden = true;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []) as Blob[];
      input.remove();
      resolve((await Promise.all(files.map(reduce))).filter((x): x is string => !!x));
    };
    input.oncancel = () => { input.remove(); resolve([]); };
    document.body.append(input);
    input.click();
  });
}

export async function reduce(file: Blob): Promise<string | null> {
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!picture) return null;
  const k = Math.min(1, 2000 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * k), height: Math.round(picture.height * k) });
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.87);
}
