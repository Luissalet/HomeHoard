import { useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useData } from '../../src/db/provider';
import { getServerSync, SERVER_URL } from '../../src/db/serverSync';
import { SYNC_LABEL, useSyncStatus } from '../../src/db/useSync';
import { discardRestoredPhotos, exportBackup, pickBackup, updateFaustus } from '../../src/features/backup';
import { said, things, tr } from '../../src/i18n';
import { colors, setTheme, space, themeName, type ThemeName, type } from '../../src/theme';
import { Field, Segmented } from '../../src/ui/form';
import { Button, Chip, Input } from '../../src/ui/components';
import { Dialog } from '../../src/ui/Dialog';
import { Block, Datum, Dim, Page } from '../../src/ui/Page';
import { ROOM_COLORS } from '../../src/ui/kinds';
import { usePrompt } from '../../src/ui/PromptProvider';
import { useToast } from '../../src/ui/ToastProvider';
import type { Tag } from '../../src/db/types';

export default function AjustesScreen() {
  const data = useData();
  const prompt = usePrompt();
  const toast = useToast();
  const qc = useQueryClient();
  const [tagEdit, setTagEdit] = useState<Tag | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const sync = useSyncStatus();
  const connected = sync.base !== null;
  const [theme, showTheme] = useState<ThemeName>(themeName);

  const homesQ = useQuery({
    queryKey: ['settingsHomes'],
    queryFn: async () => {
      const homes = await data.listHomes();
      const withFloors = await Promise.all(
        homes.map(async (h) => ({ home: h, floors: await data.listFloors(h.id) }))
      );
      return withFloors;
    },
  });
  const tagsQ = useQuery({ queryKey: ['tags'], queryFn: () => data.listTags() });
  const statsQ = useQuery({ queryKey: ['stats'], queryFn: () => data.getStats() });

  const refresh = () => qc.invalidateQueries();

  async function addHome() {
    const name = await prompt({ title: tr('Nueva vivienda', 'New home'), placeholder: tr('p. ej. Trastero', 'e.g. Storage unit'), confirmLabel: tr('Crear', 'Create') });
    if (!name) return;
    const home = await data.addHome(name, 'storage');
    await data.addFloor(home.id, tr('Planta única', 'Only floor'), 800, 600);
    refresh();
  }

  async function addFloor(homeId: string) {
    const name = await prompt({ title: tr('Nueva planta', 'New floor'), placeholder: tr('p. ej. Piso 1', 'e.g. First floor'), confirmLabel: tr('Crear', 'Create') });
    if (!name) return;
    await data.addFloor(homeId, name, 900, 700);
    refresh();
  }

  async function addTag() {
    const name = await prompt({ title: tr('Nueva etiqueta', 'New tag'), placeholder: tr('p. ej. Frágil', 'e.g. Fragile'), confirmLabel: tr('Crear', 'Create') });
    if (!name) return;
    await data.createTag(name);
    refresh();
  }

  async function doExport() {
    try {
      const { filename, whole } = await exportBackup(data);
      toast(whole ? tr(`Copia guardada: ${filename}`, `Copy saved: ${filename}`)
        : tr(`Copia guardada sin lo que solo guarda el ordenador (préstamos, colecciones…): ${filename}`, `Copy saved without what only the computer keeps (loans, collections…): ${filename}`));
    } catch (e) {
      toast(tr('No se pudo exportar la copia', 'The copy could not be exported'));
    }
  }

  async function syncFaustus() {
    try {
      const count = await updateFaustus(data);
      toast(tr(`Guardado en el ordenador: ${count} objetos`, `Saved on the computer: ${count} items`));
    } catch (error) {
      toast(error instanceof Error ? said(error.message) : tr('No se pudo actualizar Faustus', 'It could not be sent'));
    }
  }

  async function doImport() {
    setConfirmImport(false);
    const bundle = await pickBackup();
    if (!bundle) {
      toast(tr('Importación cancelada o archivo no válido', 'Import cancelled or file not valid'));
      return;
    }
    try {
      await data.importAll(bundle);
      const sent = getServerSync();
      const whole = sent ? await sent.restoreKept(bundle) : !bundle.collections;
      refresh();
      const n = bundle.data.items.filter((i) => i.deleted_at == null).length;
      toast(connected ? tr(`Copia combinada con la casa del ordenador: ${things(n)}`, `Copy merged with the home on the computer: ${things(n)}`) : tr(`Inventario restaurado: ${things(n)}`, `Inventory restored: ${things(n)}`));
      if (!whole) toast(tr('Los préstamos, las colecciones y lo demás que guarda el ordenador no se han importado', 'Loans, collections and the rest the computer keeps were not imported'));
    } catch (error) {
      await discardRestoredPhotos(bundle);
      toast(error instanceof Error && error.message.includes('espacio disponible')
        ? said(error.message) : tr('El archivo no es una copia válida de HomeHoard', 'The file is not a valid copy of this app'));
    }
  }

  const s = statsQ.data;
  const pc = getServerSync()?.status.base || SERVER_URL;
  const page = (path: string) => { void Linking.openURL(`${pc}${path}`); };
  const here = Platform.OS === 'web' && ['127.0.0.1', 'localhost'].includes(window.location.hostname);

  return (
    <Page title={tr('Ajustes', 'Settings')}>
      <View style={styles.columns}>
        <View style={styles.column}>
          <Block title={tr('Aspecto', 'Look')}>
            <Segmented<ThemeName> options={[{ key: 'dark', label: tr('Oscuro', 'Dark') }, { key: 'light', label: tr('Claro', 'Light') }]} value={theme}
              onChange={(name) => { showTheme(name); if (!setTheme(name)) toast(tr('Se verá al volver a abrir la app', 'It will show when you reopen the app')); }} />
          </Block>
          {(homesQ.data ?? []).map(({ home, floors }) => (
            <Block key={home.id} title={home.name}>
              <Datum label={tr('Plantas', 'Floors')}>{floors.map((f) => f.name).join(', ')}</Datum>
              <Button small label={tr('Planta', 'Floor')} icon="add" variant="ghost" onPress={() => addFloor(home.id)} />
            </Block>
          ))}
          <Block>
            <Button small label={tr('Vivienda', 'Home')} icon="add" variant="ghost" onPress={addHome} />
          </Block>
          <Block title={tr('Etiquetas', 'Tags')}>
            <View style={styles.tags}>
              {(tagsQ.data ?? []).map((t) => <Chip key={t.id} label={t.name} color={t.color} onPress={() => setTagEdit(t)} />)}
              <Button label={tr('Nueva', 'New')} icon="add" variant="ghost" onPress={addTag} />
            </View>
          </Block>
          {s ? <Block title={tr('Inventario', 'Inventory')}>
            <Datum label={tr('Objetos', 'Items')}>{tr(`${s.items}, ${s.totalQuantity} unidades`, `${s.items}, ${s.totalQuantity} units`)}</Datum>
            <Datum label={tr('Con foto', 'With a photo')}>{String(s.photos)}</Datum>
            <Datum label={tr('Favoritos', 'Favourites')}>{String(s.favorites)}</Datum>
            <Datum label={tr('Muebles', 'Furniture')}>{String(s.containers)}</Datum>
            <Datum label={tr('Habitaciones', 'Rooms')}>{String(s.rooms)}</Datum>
            <Datum label={tr('Versión', 'Version')}>{Constants.expoConfig?.version ?? '0.3.0'}</Datum>
          </Block> : null}
        </View>
        <View style={styles.column}>
          <Block title={tr('Copia de seguridad', 'Backup')}>
            <Dim>{connected ? tr('Al importar, la copia se junta con la casa del ordenador y de cada cosa queda el cambio más reciente.', 'When you import, the copy is merged with the home on the computer and the latest change of each thing stays.') : tr('Al importar, la copia sustituye todo lo que hay.', 'When you import, the copy replaces everything there is.')}</Dim>
            {confirmImport ? (
              <View style={styles.row}>
                <Button label={connected ? tr('Juntar la copia', 'Merge the copy') : tr('Sustituir todo', 'Replace everything')} variant="danger" onPress={doImport} />
                <Button label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => setConfirmImport(false)} />
              </View>
            ) : (
              <View style={styles.row}>
                <Button label={tr('Exportar', 'Export')} variant="ghost" onPress={doExport} />
                <Button label={tr('Importar', 'Import')} variant="ghost" onPress={() => setConfirmImport(true)} />
              </View>
            )}
          </Block>
          <Block title={tr('Ordenador', 'Computer')}>
            {here ? <>
              <Datum label={tr('Estado', 'State')}>{SYNC_LABEL[sync.mode]}</Datum>
              {sync.lastSync ? <Datum label={tr('Al día desde', 'Up to date since')}>{new Date(sync.lastSync).toLocaleTimeString()}</Datum> : null}
              {sync.pending ? <Datum label={tr('Sin enviar', 'Not sent')}>{String(sync.pending)}</Datum> : null}
              <View style={styles.row}>
                <Button label={tr('Enviar ahora', 'Send now')} variant="ghost" onPress={syncFaustus} />
                <Button label={tr('Importar una copia del móvil', 'Import a copy from the phone')} variant="ghost" onPress={() => page('/importar')} />
              </View>
            </> : <Dim>{tr('Exporta una copia, pásala al ordenador e impórtala en http://127.0.0.1:5196/importar.', 'Export a copy, move it to the computer and import it at http://127.0.0.1:5196/importar.')}</Dim>}
          </Block>
          <Block title={tr('Etiquetas para imprimir', 'Printed labels')}>
            <Button label={tr('Hacer etiquetas', 'Make labels')} variant="ghost" onPress={() => page('/etiquetas')} />
          </Block>
          <Block title="Home Assistant">
            <Button label={tr('Conexión y reglas', 'Connection and rules')} variant="ghost" onPress={() => page('/homeassistant')} />
          </Block>
        </View>
      </View>
      <TagDialog key={tagEdit?.id ?? ''} tag={tagEdit} onClose={() => setTagEdit(null)} onSaved={() => { setTagEdit(null); refresh(); }} />
    </Page>
  );
}

function TagDialog({ tag, onClose, onSaved }: { tag: Tag | null; onClose: () => void; onSaved: () => void }) {
  const data = useData();
  const toast = useToast();
  const [name, setName] = useState(tag?.name ?? '');
  const [color, setColor] = useState<string | null>(tag?.color ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!tag) return null;
  return (
    <Dialog title={tr('Etiqueta', 'Tag')} visible onClose={onClose} width={380}>
      <Field label={tr('Nombre', 'Name')}><Input value={name} onChangeText={setName} accessibilityLabel={tr('Nombre', 'Name')} /></Field>
      <Field label={tr('Color', 'Colour')}>
        <View style={styles.row}>
          {ROOM_COLORS.map((c) => (
            <Pressable key={c} accessibilityRole="button" accessibilityLabel={c} accessibilityState={{ selected: color === c }} onPress={() => setColor(color === c ? null : c)}
              style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchOn]} />
          ))}
        </View>
      </Field>
      {confirmDelete ? <Text style={styles.warn}>{tr(`Se quita de todos los objetos.`, `It is removed from every item.`)}</Text> : null}
      <View style={styles.row}>
        {confirmDelete ? <>
          <Button label={tr('Borrar etiqueta', 'Delete tag')} variant="danger" onPress={async () => { await data.deleteTag(tag.id); toast(tr(`${tag.name}: borrada`, `${tag.name}: deleted`)); onSaved(); }} />
          <Button label={tr('Cancelar', 'Cancel')} variant="ghost" onPress={() => setConfirmDelete(false)} />
        </> : <>
          <Button label={tr('Guardar', 'Save')} disabled={!name.trim()} onPress={async () => { await data.updateTag(tag.id, { name: name.trim(), color }); onSaved(); }} />
          <Button label={tr('Borrar', 'Delete')} variant="ghost" onPress={() => setConfirmDelete(true)} />
        </>}
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' },
  column: { flexGrow: 1, flexBasis: 340, maxWidth: 620, minWidth: 0 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  warn: { color: colors.text, fontSize: type.f2 },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: colors.text },
});
