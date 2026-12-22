// Inventario con fotos: hacerlas, y decir qué se ha visto. Lo nuevo sale en la lista del sitio como propuesta.
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { tr } from '../i18n';
import { colors, radius, space, type } from '../theme';
import { Button, IconButton, Input } from '../ui/components';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/form';
import { Dim } from '../ui/Page';
import { useItemActions } from './ItemActionsSheet';
import { forgetLook, lookAgain, pickPhotos, startLook, type Look, type LookThing, type PlaceKind } from './lookApi';

const MAX = 8;
const onPhone = () => Platform.OS === 'web' && typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export function PhotoLookSheet({ kind, id, name, visible, onClose }: { kind: PlaceKind; id: string; name: string; visible: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async (camera: boolean) => { const more = await pickPhotos(camera); setPhotos((had) => [...had, ...more].slice(0, MAX)); };
  const send = async () => {
    setBusy(true); setError('');
    try {
      await startLook(kind, id, photos, note);
      setPhotos([]); setNote('');
      await client.invalidateQueries({ queryKey: ['photoLooks', kind, id] });
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog title={tr(`Fotos de ${name}`, `Photos of ${name}`)} visible={visible} onClose={onClose} width={520}>
      {photos.length ? (
        <View style={styles.photos}>
          {photos.map((x, i) => (
            <View key={i} style={styles.photo}>
              <Image source={{ uri: x }} style={StyleSheet.absoluteFill} contentFit="cover" />
              <View style={styles.remove}><IconButton icon="close" label={tr(`Quitar la foto ${i + 1}`, `Remove photo ${i + 1}`)} onPress={() => setPhotos((had) => had.filter((_, k) => k !== i))} /></View>
            </View>
          ))}
        </View>
      ) : <Dim>{tr('Abre el cajón o la puerta, aparta lo que tape y haz una o varias fotos de cerca.', 'Open the drawer or the door, move what is in the way and take one or several close photos.')}</Dim>}
      <View style={styles.row}>
        {onPhone() ? <Button label={tr('Hacer foto', 'Take photo')} icon="camera-outline" variant="ghost" disabled={photos.length >= MAX} onPress={() => void add(true)} /> : null}
        <Button label={tr('Elegir fotos', 'Choose photos')} icon="images-outline" variant="ghost" disabled={photos.length >= MAX} onPress={() => void add(false)} />
      </View>
      <Field label={tr('Algo que ayude (opcional)', 'Anything that helps (optional)')}>
        <Input value={note} onChangeText={setNote} accessibilityLabel={tr('Algo que ayude', 'Anything that helps')} placeholder={tr('Los botes blancos son de pintura', 'The white tins are paint')} maxLength={400} />
      </Field>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Button label={busy ? tr('Enviando…', 'Sending…') : tr('Ver qué hay', 'See what is there')} disabled={!photos.length || busy} onPress={() => void send()} />
    </Dialog>
  );
}

const names = (rows: LookThing[]) => rows.map((x) => x.name).join(', ');

/** Lo que ha salido de las fotos de un sitio, encima de su lista. */
export function PhotoLooks({ looks, kind, id }: { looks: Look[]; kind: PlaceKind; id: string }) {
  const client = useQueryClient();
  const act = async (work: Promise<unknown>) => { await work.catch(() => undefined); await client.invalidateQueries({ queryKey: ['photoLooks', kind, id] }); };
  return <>{looks.map((look) => <One key={look.id} look={look} again={() => void act(lookAgain(look.id))} forget={() => void act(forgetLook(look.id))} />)}</>;
}

function One({ look, again, forget }: { look: Look; again: () => void; forget: () => void }) {
  const actions = useItemActions();
  const fewer = look.same.filter((x) => typeof x.had === 'number' && x.seen! < x.had);
  const photos = look.photos === 1 ? tr('la foto', 'the photo') : tr(`las ${look.photos} fotos`, `the ${look.photos} photos`);
  const done = look.status === 'done';
  const same = look.same.filter((x) => !fewer.includes(x));
  // Con algo por decidir, el recuento ya lo dice la propuesta: aquí queda lo que ella no cuenta.
  const said = look.status === 'looking' ? tr(`Mirando ${photos}…`, `Looking at ${photos}…`)
    : look.status === 'waiting' ? tr(`Guardo ${photos} hasta que se encienda el modelo que las mira.`, `Keeping ${photos} until the model that reads them is on.`)
    : look.status === 'failed' ? tr(`No he podido mirar ${photos}.`, `I could not look at ${photos}.`)
    : look.pending ? '' : look.summary;
  if (done && !said && !look.missing.length && !look.same.length) return null;
  return (
    <View style={styles.look} accessibilityLiveRegion="polite">
      {look.status === 'looking' ? <ActivityIndicator size="small" color={colors.textDim} /> : null}
      <View style={styles.lines}>
        {said ? <Text style={styles.said}>{said}</Text> : null}
        {look.status === 'failed' && look.error && look.error !== 'bad_answer' ? <Text style={styles.dim}>{look.error}</Text> : null}
        {done && look.missing.length ? (
          <View style={styles.missing}>
            <Text style={styles.dim}>{tr('En las fotos no se ve:', 'Not seen in the photos:')}</Text>
            {look.missing.map((x, i) => <Pressable key={x.item} accessibilityRole="button" onPress={() => actions.open(x.item!)}><Text style={styles.link}>{x.name}{i < look.missing.length - 1 ? ',' : ''}</Text></Pressable>)}
          </View>
        ) : null}
        {done && fewer.length ? <Text style={styles.dim}>{fewer.map((x) => tr(`${x.name}: se ven ${x.seen} de ${x.had}`, `${x.name}: ${x.seen} of ${x.had} seen`)).join('. ')}.</Text> : null}
        {done && same.length ? <Text style={styles.dim}>{tr('Ya apuntado:', 'Already written down:')} {names(same)}</Text> : null}
      </View>
      {look.status === 'waiting' || look.status === 'failed' ? <Button small variant="ghost" label={tr('Mirar ahora', 'Look now')} onPress={again} /> : null}
      {look.status !== 'looking' ? <IconButton icon="close" label={done ? tr('Cerrar', 'Close') : tr('Descartar las fotos', 'Discard the photos')} onPress={forget} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  photo: { width: 112, height: 112, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.sunken },
  remove: { position: 'absolute', right: 2, top: 2, borderRadius: radius.md, backgroundColor: colors.surface },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  error: { color: colors.danger, fontSize: type.f2 },
  look: { flexDirection: 'row', alignItems: 'flex-start', gap: space(2), paddingHorizontal: space(3), paddingVertical: space(2), borderBottomWidth: 1, borderBottomColor: colors.border },
  lines: { flex: 1, gap: space(1), paddingVertical: space(1) },
  said: { color: colors.text, fontSize: type.f2, lineHeight: 20 },
  dim: { color: colors.textDim, fontSize: type.f2, lineHeight: 20 },
  missing: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 2 },
  link: { color: colors.text, fontSize: type.f2, lineHeight: 20, textDecorationLine: 'underline', textDecorationColor: colors.textOff },
});
