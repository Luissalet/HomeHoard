// Inventario con fotos: hacerlas, y decidir qué se guarda de lo que el ordenador ha visto en ellas.
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSyncStatus } from '../db/useSync';
import { tr } from '../i18n';
import { colors, radius, space } from '../theme';
import { Button, Card, Input, SectionTitle } from '../ui/components';
import { useToast } from '../ui/ToastProvider';
import { SheetShell } from './CreateSheets';
import { useItemActions } from './ItemActionsSheet';
import { cropUrl, decideLook, forgetLook, lookAgain, pickPhotos, startLook, useLooks, type Look, type LookThing, type PlaceKind } from './lookApi';
import { flushLocal, refreshFromServer } from './serverApi';

const MAX = 8;
const onPhone = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** El botón y lo que ha salido de las fotos de una habitación o un mueble. Solo con el ordenador conectado. */
export function PhotoInventory({ kind, id, name }: { kind: PlaceKind; id: string; name: string }) {
  const online = useSyncStatus().mode === 'online' && Platform.OS === 'web';
  const looks = useLooks(kind, id);
  const [open, setOpen] = useState(false);
  if (!online) return null;
  return (
    <>
      <Button label={tr('Inventariar con fotos', 'Inventory from photos')} variant="ghost" onPress={() => setOpen(true)} />
      {looks.map((look) => <One key={look.id} look={look} kind={kind} id={id} />)}
      <PhotoSheet kind={kind} id={id} name={name} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

function PhotoSheet({ kind, id, name, visible, onClose }: { kind: PlaceKind; id: string; name: string; visible: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async (camera: boolean) => { const more = await pickPhotos(camera); setPhotos((had) => [...had, ...more].slice(0, MAX)); };
  const send = async () => {
    setBusy(true); setError('');
    try {
      await flushLocal();
      await startLook(kind, id, photos, note);
      setPhotos([]); setNote('');
      await client.invalidateQueries({ queryKey: ['photoLooks', kind, id] });
      onClose();
    } catch (e) { setError(why(e)); } finally { setBusy(false); }
  };
  return (
    <SheetShell title={tr(`Fotos de ${name}`, `Photos of ${name}`)} visible={visible} onClose={onClose}>
      {photos.length ? (
        <View style={styles.photos}>
          {photos.map((x, i) => (
            <View key={i} style={styles.photo}>
              <Image source={{ uri: x }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              <Pressable accessibilityRole="button" accessibilityLabel={tr(`Quitar la foto ${i + 1}`, `Remove photo ${i + 1}`)} style={styles.remove} onPress={() => setPhotos((had) => had.filter((_, k) => k !== i))}>
                <Ionicons name="close" size={18} color={colors.text} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {onPhone() ? <Button label={tr('Hacer foto', 'Take photo')} variant="ghost" disabled={photos.length >= MAX} onPress={() => void add(true)} /> : null}
      <Button label={tr('Elegir fotos', 'Choose photos')} variant="ghost" disabled={photos.length >= MAX} onPress={() => void add(false)} />
      <Input value={note} onChangeText={setNote} accessibilityLabel={tr('Algo que ayude', 'Anything that helps')} placeholder={tr('Algo que ayude (opcional)', 'Anything that helps (optional)')} maxLength={400} />
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Button label={busy ? tr('Enviando…', 'Sending…') : tr('Ver qué hay', 'See what is there')} disabled={!photos.length || busy} onPress={() => void send()} />
    </SheetShell>
  );
}

const detail = (x: LookThing): string => {
  if (x.from) { const from = x.from.split(' › ').slice(2).join(' › ') || x.from; return tr(`Estaba en ${from}`, `It was in ${from}`); }
  if (x.had !== undefined) return tr(`Se ven ${x.seen}; había ${x.had}`, `${x.seen} seen; ${x.had} written down`);
  return tr('Nuevo', 'New');
};

/** Lo que ha salido de unas fotos: se guarda lo marcado y se descarta el resto. */
function One({ look, kind, id }: { look: Look; kind: PlaceKind; id: string }) {
  const client = useQueryClient();
  const actions = useItemActions();
  const toast = useToast();
  const [off, setOff] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const things = [...look.added, ...look.moved, ...look.more].filter((x) => x.pending && x.item);
  const reload = () => client.invalidateQueries({ queryKey: ['photoLooks', kind, id] });
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); } catch (e) { toast(why(e)); }
    await reload();
    setBusy(false);
  };
  const decide = () => act(async () => {
    const keep = things.map((x) => x.item!).filter((x) => !off.includes(x));
    await decideLook(look.id, keep, things.map((x) => x.item!).filter((x) => off.includes(x)));
    await forgetLook(look.id);
    await refreshFromServer();
    await client.invalidateQueries();
    toast(keep.length === 0 ? tr('No se ha guardado nada', 'Nothing was kept') : keep.length === 1 ? tr('1 guardado', '1 kept') : tr(`${keep.length} guardados`, `${keep.length} kept`));
  });
  const done = look.status === 'done';
  const fewer = look.same.filter((x) => typeof x.had === 'number' && x.seen! < x.had);
  const same = look.same.filter((x) => !fewer.includes(x));
  const count = look.photos === 1 ? tr('la foto', 'the photo') : tr(`las ${look.photos} fotos`, `the ${look.photos} photos`);
  const said = look.status === 'looking' ? tr(`Mirando ${count}…`, `Looking at ${count}…`)
    : look.status === 'waiting' ? tr(`Guardo ${count} hasta que se encienda el modelo que las mira.`, `Keeping ${count} until the model that reads them is on.`)
    : look.status === 'failed' ? tr(`No he podido mirar ${count}.`, `I could not look at ${count}.`)
    : look.summary;
  return (
    <Card style={styles.card}>
      <SectionTitle>{tr('Visto en las fotos', 'Seen in the photos')}</SectionTitle>
      <View style={styles.line} accessibilityLiveRegion="polite">
        {look.status === 'looking' ? <ActivityIndicator size="small" color={colors.accent} /> : null}
        <Text style={styles.said}>{said}</Text>
      </View>
      {look.status === 'failed' && look.error && look.error !== 'bad_answer' ? <Text style={styles.dim}>{look.error}</Text> : null}
      {done ? things.map((x) => {
        const checked = !off.includes(x.item!);
        return (
          <Pressable key={x.item} accessibilityRole="checkbox" accessibilityState={{ checked }} aria-checked={checked} accessibilityLabel={x.name} style={styles.thing}
            onPress={() => setOff((had) => (checked ? [...had, x.item!] : had.filter((y) => y !== x.item)))}>
            <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? colors.accent : colors.textDim} />
            {x.cut ? <Image source={{ uri: cropUrl(x.item!) }} style={styles.crop} resizeMode="cover" /> : null}
            <View style={styles.grow}>
              <Text style={styles.name}>{x.name}{(x.quantity ?? 1) > 1 ? ` × ${x.quantity}` : ''}</Text>
              <Text style={styles.dim}>{detail(x)}</Text>
            </View>
          </Pressable>
        );
      }) : null}
      {done && look.missing.length ? (
        <View style={styles.missing}>
          <Text style={styles.dim}>{tr('En las fotos no se ve:', 'Not seen in the photos:')}</Text>
          {look.missing.map((x, i) => <Pressable key={x.item} accessibilityRole="button" onPress={() => actions.open(x.item!)}><Text style={styles.link}>{x.name}{i < look.missing.length - 1 ? ',' : ''}</Text></Pressable>)}
        </View>
      ) : null}
      {done && fewer.length ? <Text style={styles.dim}>{fewer.map((x) => tr(`${x.name}: se ven ${x.seen} de ${x.had}`, `${x.name}: ${x.seen} of ${x.had} seen`)).join('. ')}.</Text> : null}
      {done && same.length ? <Text style={styles.dim}>{tr('Ya apuntado:', 'Already written down:')} {same.map((x) => x.name).join(', ')}</Text> : null}
      {done && things.length ? <Button label={tr('Guardar lo marcado', 'Keep the ticked ones')} disabled={busy} onPress={() => void decide()} /> : null}
      {look.status === 'waiting' || look.status === 'failed' ? <Button label={tr('Mirar ahora', 'Look now')} variant="ghost" disabled={busy} onPress={() => void act(() => lookAgain(look.id))} /> : null}
      {look.status !== 'looking' && !(done && things.length) ? <Button label={done ? tr('Cerrar', 'Close') : tr('Descartar las fotos', 'Discard the photos')} variant="ghost" disabled={busy} onPress={() => void act(() => forgetLook(look.id))} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  photo: { width: 96, height: 96, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.surface2 },
  remove: { position: 'absolute', right: 2, top: 2, padding: space(1), borderRadius: radius.pill, backgroundColor: colors.surface },
  error: { color: colors.danger, fontSize: 14 },
  card: { gap: space(3) },
  line: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  said: { color: colors.text, fontSize: 14, flex: 1 },
  dim: { color: colors.textDim, fontSize: 13 },
  thing: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  crop: { width: 44, height: 44, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  grow: { flex: 1 },
  name: { color: colors.text, fontSize: 15, fontWeight: '600' },
  missing: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 },
  link: { color: colors.accent, fontSize: 13, fontWeight: '600' },
});
