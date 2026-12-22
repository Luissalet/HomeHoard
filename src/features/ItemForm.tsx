import { Ionicons } from '../ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useData } from '../db/provider';
import { normalizeText } from '../db/searchUtil';
import type { ID } from '../db/types';
import { tr } from '../i18n';
import { colors, radius, space, type, useWide } from '../theme';
import { Button, Chip, IconButton, Input, Stepper } from '../ui/components';
import { Field } from '../ui/form';
import { usePrompt } from '../ui/PromptProvider';
import { LocationPicker, type LocationValue } from './LocationPicker';
import { NowUnder, useNow } from './Now';
import { proposed } from './Proposals';
import { cameraAvailable, persistPhoto, pickFromLibrary, takePhoto } from './photos';
import { acknowledgeItemFields, changedItemFields, type ItemValues } from './itemPatch';
import type { UpdateItemInput } from '../db/types';

export interface ItemFormValues {
  name: string;
  description: string | null;
  quantity: number;
  roomId: ID;
  containerId: ID | null;
  photoUri: string | null;
  favorite: boolean;
  tagIds: ID[];
}

export interface ItemFormInitial {
  name?: string;
  description?: string | null;
  quantity?: number;
  location?: LocationValue;
  photoUri?: string | null;
  favorite?: boolean;
  tagIds?: ID[];
}

export function ItemForm({
  initial,
  submitLabel,
  onSubmit,
  onSubmitAndAnother,
  onSubmitted,
  checkDuplicates = false,
  saveWhenChanged = false,
  itemId,
}: {
  /** El objeto que se edita: lo que se propone para él sale debajo de cada campo. */
  itemId?: ID;
  initial?: ItemFormInitial;
  submitLabel: string;
  onSubmit: (v: ItemFormValues, patch: UpdateItemInput) => Promise<void> | void;
  onSubmitAndAnother?: (v: ItemFormValues) => Promise<void> | void;
  onSubmitted?: () => void;
  /** En alta: avisa si ya existe un objeto con nombre parecido. */
  checkDuplicates?: boolean;
  /** En la ficha: el botón de guardar sale cuando hay algo que guardar. */
  saveWhenChanged?: boolean;
}) {
  const wide = useWide();
  const now = useNow('item', itemId);
  const data = useData();
  const prompt = usePrompt();
  const qc = useQueryClient();

  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const [photoUri, setPhotoUri] = useState<string | null>(initial?.photoUri ?? null);
  const [favorite, setFavorite] = useState(initial?.favorite ?? false);
  const [tagIds, setTagIds] = useState<ID[]>(initial?.tagIds ?? []);
  const [location, setLocation] = useState<LocationValue>(
    initial?.location ?? { roomId: null, containerId: null, label: '' }
  );
  const [busy, setBusy] = useState(false);
  const [dupQuery, setDupQuery] = useState('');

  const tagsQ = useQuery({ queryKey: ['tags'], queryFn: () => data.listTags() });

  // Aviso de duplicados (debounced, solo en alta).
  useEffect(() => {
    if (!checkDuplicates) return;
    const t = setTimeout(() => setDupQuery(name.trim()), 350);
    return () => clearTimeout(t);
  }, [name, checkDuplicates]);

  const dupQ = useQuery({
    queryKey: ['dupCheck', dupQuery],
    enabled: checkDuplicates && dupQuery.length >= 3,
    queryFn: () => data.searchItems(dupQuery),
  });

  const duplicate =
    checkDuplicates && dupQuery.length >= 3
      ? (dupQ.data ?? []).find((i) => normalizeText(i.name) === normalizeText(dupQuery)) ?? null
      : null;

  const canSubmit = name.trim().length > 0 && !!location.roomId && !busy;

  const collect = (): ItemFormValues => ({
    name: name.trim(),
    description: description.trim() ? description.trim() : null,
    quantity,
    roomId: location.roomId!,
    containerId: location.containerId,
    photoUri,
    favorite,
    tagIds,
  });
  const current = useRef<ItemValues>(collect());
  current.current = collect();
  const saved = useRef<ItemValues>({ ...collect(), tagIds: [...tagIds] });
  const incoming = {
    name: initial?.name ?? '', description: initial?.description || null,
    quantity: initial?.quantity ?? 1, roomId: initial?.location?.roomId ?? '',
    containerId: initial?.location?.containerId ?? null, photoUri: initial?.photoUri ?? null,
    favorite: initial?.favorite ?? false, tagIds: initial?.tagIds ?? [],
  };
  const incomingKey = JSON.stringify(incoming);
  useEffect(() => {
    const changed = changedItemFields(saved.current, current.current);
    if (changed.name === undefined) setName(incoming.name);
    if (changed.description === undefined) setDescription(incoming.description ?? '');
    if (changed.quantity === undefined) setQuantity(incoming.quantity);
    if (changed.photo_uri === undefined) setPhotoUri(incoming.photoUri);
    if (changed.favorite === undefined) setFavorite(incoming.favorite);
    if (changed.tagIds === undefined) setTagIds(incoming.tagIds);
    if (changed.room_id === undefined && initial?.location) setLocation(initial.location);
    saved.current = incoming;
  }, [incomingKey]);

  async function addPhoto(fromCamera: boolean) {
    const uri = fromCamera ? await takePhoto() : await pickFromLibrary();
    if (!uri) return;
    const saved = await persistPhoto(uri);
    setPhotoUri(saved);
  }

  async function newTag() {
    const tagName = await prompt({ title: tr('Nueva etiqueta', 'New tag'), placeholder: tr('Frágil', 'Fragile'), confirmLabel: tr('Crear', 'Create') });
    if (!tagName) return;
    const tag = await data.createTag(tagName);
    qc.invalidateQueries({ queryKey: ['tags'] });
    setTagIds((prev) => (prev.includes(tag.id) ? prev : [...prev, tag.id]));
  }

  const toggleTag = (id: ID) => setTagIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));

  async function submit(another: boolean) {
    if (!canSubmit) return;
    setBusy(true);
    try {
      const values = collect();
      if (another && onSubmitAndAnother) {
        await onSubmitAndAnother(values);
        // Mantiene la ubicación; limpia el resto para meter el siguiente objeto rápido.
        setName('');
        setDescription('');
        setQuantity(1);
        setPhotoUri(null);
        setFavorite(false);
        setTagIds([]);
        setDupQuery('');
      } else {
        const patch = changedItemFields(saved.current, values);
        await onSubmit(values, patch);
        // A later edit stays on screen; acknowledge only the values that were sent.
        const later = changedItemFields(values, current.current);
        saved.current = acknowledgeItemFields(saved.current, values, patch);
        if (!Object.keys(later).length) onSubmitted?.();
      }
    } finally {
      setBusy(false);
    }
  }

  const dirty = Object.keys(changedItemFields(saved.current, current.current)).length > 0;
  return (
    <View style={[styles.form, wide && styles.formWide]}>
      <View style={styles.photoCol}>
        <View style={[styles.photoBox, wide && styles.photoWide]}>
          {photoUri ? <Image source={{ uri: photoUri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Ionicons name="image-outline" size={24} color={colors.textOff} />}
        </View>
        <View style={styles.photoButtons}>
          <Button small label={photoUri ? tr('Cambiar foto', 'Change photo') : tr('Añadir foto', 'Add photo')} variant="ghost" onPress={() => addPhoto(false)} />
          {cameraAvailable ? <Button small label={tr('Cámara', 'Camera')} variant="ghost" onPress={() => addPhoto(true)} /> : null}
          {photoUri ? <IconButton icon="trash-outline" label={tr('Quitar foto', 'Remove photo')} onPress={() => setPhotoUri(null)} /> : null}
        </View>
      </View>
      <View style={styles.fields}>
        <View {...proposed('name')}>
          <Field label={tr('Nombre', 'Name')}><Input placeholder={tr('Qué es', 'What it is')} value={name} onChangeText={setName} autoFocus={!initial?.name} accessibilityLabel={tr('Nombre', 'Name')} /></Field><NowUnder change={now.name} />
          {duplicate ? <Text style={styles.dup}>{tr('Ya tienes', 'You already have')} {duplicate.name}{duplicate.quantity > 1 ? ` (×${duplicate.quantity})` : ''} {tr('en', 'in')} {duplicate.containerName ? `${duplicate.roomName} › ${duplicate.containerName}` : duplicate.roomName}. {tr('Quizá prefieras subir su cantidad.', 'You may prefer to raise its quantity.')}</Text> : null}
        </View>
        <View {...proposed('place')}><Field label={tr('Está en', 'Kept in')}><LocationPicker value={location} onChange={setLocation} /></Field><NowUnder change={now.place} /></View>
        <View style={styles.pair}>
          <View {...proposed('quantity')}><Field label={tr('Cantidad', 'Quantity')}><Stepper label={tr('Cantidad', 'Quantity')} value={quantity} onChange={setQuantity} /></Field><NowUnder change={now.quantity} /></View>
          <View {...proposed('favorite')}><Field label={tr('Favorito', 'Favourite')}>
            <IconButton icon={favorite ? 'star' : 'star-outline'} label={favorite ? tr('Quitar de favoritos', 'Remove from favourites') : tr('Marcar como favorito', 'Mark as favourite')} color={favorite ? colors.accent2 : undefined} onPress={() => setFavorite((f) => !f)} />
          </Field><NowUnder change={now.favorite} /></View>
        </View>
        <View {...proposed('tags')}><Field label={tr('Etiquetas', 'Tags')}>
          <View style={styles.tags}>
            {(tagsQ.data ?? []).map((t) => <Chip key={t.id} label={t.name} color={t.color} selected={tagIds.includes(t.id)} onPress={() => toggleTag(t.id)} />)}
            <Button small label={tr('Nueva', 'New')} icon="add" variant="ghost" onPress={newTag} />
          </View>
        </Field><NowUnder change={now.tags} /></View>
        <View {...proposed('note')}><Field label={tr('Notas', 'Notes')}><Input value={description} onChangeText={setDescription} multiline accessibilityLabel={tr('Notas', 'Notes')} /></Field><NowUnder change={now.note} /></View>
        {!saveWhenChanged || dirty || busy ? (
          <View style={styles.pair}>
            <Button label={busy ? tr('Guardando…', 'Saving…') : submitLabel} disabled={!canSubmit} onPress={() => submit(false)} />
            {onSubmitAndAnother ? <Button label={tr('Guardar y añadir otro', 'Save and add another')} variant="ghost" disabled={!canSubmit} onPress={() => submit(true)} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space(4), paddingVertical: space(2) },
  formWide: { flexDirection: 'row', gap: space(6) },
  photoCol: { gap: space(2) },
  photoBox: { height: 170, borderRadius: radius.md, backgroundColor: colors.sunken, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photoWide: { width: 210, height: 210 },
  photoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  fields: { flex: 1, minWidth: 0, gap: space(3) },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), alignItems: 'flex-end' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  dup: { color: colors.warn, fontSize: type.f1, marginTop: space(1), lineHeight: 18 },
});
