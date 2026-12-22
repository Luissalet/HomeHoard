// Sheets de creación/edición de habitaciones y muebles: nombre + tipo (con
// icono) + color en un solo paso, en lugar de un prompt de texto plano.
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { tr } from '../i18n';
import { colors, radius, space, type } from '../theme';
import { Button, Input } from '../ui/components';
import { Dialog } from '../ui/Dialog';
import { CONTAINER_KINDS, containerLineIcon, ROOM_COLORS, ROOM_KINDS, roomLineIcon } from '../ui/kinds';

export interface RoomDraft {
  name: string;
  kind: string | null;
  color: string;
}

export interface ContainerDraft {
  name: string;
  kind: string | null;
}

/** La ventana de las hojas de alta y edición. */
export const SheetShell = Dialog;

export function RoomSheet({
  visible,
  onClose,
  onSubmit,
  title = tr('Habitación nueva', 'New room'),
  submitLabel = tr('Crear', 'Create'),
  initial,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (draft: RoomDraft) => void | Promise<void>;
  title?: string;
  submitLabel?: string;
  initial?: Partial<RoomDraft>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<string | null>(initial?.kind ?? null);
  const [color, setColor] = useState(initial?.color ?? ROOM_COLORS[0]);

  useEffect(() => {
    if (visible) {
      setName(initial?.name ?? '');
      setKind(initial?.kind ?? null);
      setColor(initial?.color ?? ROOM_COLORS[Math.floor(Math.random() * ROOM_COLORS.length)]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return (
    <SheetShell title={title} visible={visible} onClose={onClose}>
      <Input placeholder={tr('Despacho', 'Study')} accessibilityLabel={tr('Nombre', 'Name')} value={name} onChangeText={setName} autoFocus />

      <View>
        <Text style={styles.label}>{tr('Tipo', 'Kind')}</Text>
        <View style={styles.kindGrid}>
          {ROOM_KINDS.map((k) => (
            <Pressable
              key={k.key}
              style={[styles.kindBtn, kind === k.key && styles.kindBtnSel]}
              onPress={() => setKind(kind === k.key ? null : k.key)}
            >
              <Ionicons name={roomLineIcon(k.key)} size={18} color={colors.accent} />
              <Text style={[styles.kindLabel, kind === k.key && { color: colors.text }]}>{k.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View>
        <Text style={styles.label}>Color</Text>
        <View style={styles.colors}>
          {ROOM_COLORS.map((c) => (
            <Pressable key={c} accessibilityLabel={c} style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchSel]} {...({ dataSet: { look: 'data' } } as object)} onPress={() => setColor(c)} />
          ))}
        </View>
      </View>

      <Button
        label={submitLabel}
        onPress={async () => {
          if (!name.trim()) return;
          await onSubmit({ name: name.trim(), kind, color });
          onClose();
        }}
      />
    </SheetShell>
  );
}

export function ContainerSheet({
  visible,
  onClose,
  onSubmit,
  title = tr('Mueble nuevo', 'New furniture'),
  submitLabel = tr('Crear', 'Create'),
  initial,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (draft: ContainerDraft) => void | Promise<void>;
  title?: string;
  submitLabel?: string;
  initial?: Partial<ContainerDraft>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<string | null>(initial?.kind ?? null);

  useEffect(() => {
    if (visible) {
      setName(initial?.name ?? '');
      setKind(initial?.kind ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return (
    <SheetShell title={title} visible={visible} onClose={onClose}>
      <Input placeholder={tr('Cómoda', 'Chest of drawers')} accessibilityLabel={tr('Nombre', 'Name')} value={name} onChangeText={setName} autoFocus />

      <View>
        <Text style={styles.label}>{tr('Tipo', 'Kind')}</Text>
        <View style={styles.kindGrid}>
          {CONTAINER_KINDS.map((k) => (
            <Pressable
              key={k.key}
              style={[styles.kindBtn, kind === k.key && styles.kindBtnSel]}
              onPress={() => setKind(kind === k.key ? null : k.key)}
            >
              <Ionicons name={containerLineIcon(k.key)} size={18} color={colors.accent} />
              <Text style={[styles.kindLabel, kind === k.key && { color: colors.text }]}>{k.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Button
        label={submitLabel}
        onPress={async () => {
          if (!name.trim()) return;
          await onSubmit({ name: name.trim(), kind });
          onClose();
        }}
      />
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.textDim, fontSize: type.f1, marginBottom: space(1) },
  kindGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  kindBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(1.5),
    paddingVertical: space(2),
    paddingHorizontal: space(3),
    borderRadius: radius.sm,
    backgroundColor: colors.surface2,
  },
  kindBtnSel: { backgroundColor: colors.litSoft },
  kindLabel: { color: colors.textDim, fontSize: type.f2, fontWeight: '600' },
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  swatch: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: 'transparent' },
  swatchSel: { borderColor: colors.text },
});
