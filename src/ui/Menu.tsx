// Menú de una fila o de la barra: junto al botón en el ordenador, desde abajo en el teléfono.
import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { colors, radius, size, space, type, useWide, web } from '../theme';

export interface MenuItem { label: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; danger?: boolean; disabled?: boolean }
export type MenuEntry = MenuItem | null | false | undefined;

export function MoreMenu({ items, label, row }: { items: MenuEntry[]; label: string; row?: boolean }) {
  const wide = useWide();
  const { width, height } = useWindowDimensions();
  const button = useRef<View>(null);
  const [at, setAt] = useState<{ x: number; y: number; h: number } | null>(null);
  const shown = items.filter((x) => x !== false && x !== undefined) as (MenuItem | null)[];
  if (!shown.some(Boolean)) return null;
  const open = () => button.current?.measureInWindow((x, y, w, h) => setAt({ x: x + w, y, h }));
  const tall = shown.length * 32 + 12;
  const place = at && wide ? { top: at.y + at.h + 4 + tall > height ? Math.max(8, at.y - tall - 4) : at.y + at.h + 4, right: Math.max(8, width - at.x), minWidth: 210, maxWidth: 340, borderRadius: radius.lg }
    : { left: 0, right: 0, bottom: 0, borderTopLeftRadius: 11, borderTopRightRadius: 11, paddingBottom: space(5) };
  return (
    <>
      <Pressable ref={button} accessibilityRole="button" accessibilityLabel={label} onPress={(e) => { e.stopPropagation?.(); open(); }} hitSlop={wide ? 0 : 6}
        style={styles.button} {...({ dataSet: { lookKey: '', ...(row ? { lookMore: '' } : {}) } } as object)}>
        <Ionicons name="ellipsis-horizontal" size={16} color={colors.textMid} />
      </Pressable>
      <Modal visible={!!at} transparent animationType={wide ? 'none' : 'slide'} onRequestClose={() => setAt(null)}>
        <Pressable style={[StyleSheet.absoluteFill, !wide && { backgroundColor: 'rgba(10,10,10,0.42)' }]} accessibilityLabel={label} onPress={() => setAt(null)} />
        <View style={[styles.panel, place]} accessibilityRole="menu">
          {shown.map((item, i) => (item ? (
            <Pressable key={item.label} accessibilityRole="menuitem" disabled={item.disabled} style={styles.row} {...({ dataSet: { lookRow: '' } } as object)} onPress={() => { setAt(null); item.onPress(); }}>
              <Text style={[styles.text, item.danger && { color: colors.danger }, item.disabled && { color: colors.textOff }]}>{item.label}</Text>
            </Pressable>
          ) : <View key={`l${i}`} style={styles.line} />))}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: size.control, height: size.control, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  panel: { position: 'absolute', backgroundColor: colors.surface, padding: 5, ...web({ boxShadow: 'var(--hoard-s3, 0 12px 34px rgba(0,0,0,.45)), 0 0 0 1px var(--hoard-borde)' }), elevation: 12 },
  row: { height: size.control, minHeight: 28, justifyContent: 'center', paddingHorizontal: space(2.5), borderRadius: radius.md },
  text: { color: colors.text, fontSize: type.f2 },
  line: { height: 1, backgroundColor: colors.border, marginVertical: 4 },
});
