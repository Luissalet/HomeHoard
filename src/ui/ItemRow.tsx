import { Ionicons } from './Icon';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Tag } from '../db/types';
import { tr } from '../i18n';
import { colors, radius, size, space, type, useWide } from '../theme';
import { Now } from '../features/Now';
import type { Change } from '../features/Proposals';
import { merge } from './components';

/** Una fila de objeto. En el ordenador todo cabe en una línea; en el teléfono el sitio va debajo del nombre. */
export function ItemRow({ title, subtitle, quantity, tags, photoUri, favorite, onPress, onOpen, onLongPress, onMore, selected, chosen, mark, more, now = {} }: {
  title: string;
  subtitle?: string | null;
  quantity?: number;
  tags?: Tag[];
  photoUri?: string | null;
  favorite?: boolean;
  onPress?: () => void;
  /** Doble clic o Intro cuando pulsar solo la elige. */
  onOpen?: () => void;
  /** Pulsación larga: normalmente abre las acciones rápidas. */
  onLongPress?: () => void;
  onMore?: () => void;
  /** Casilla marcada; sin definir, la fila no tiene casilla. */
  selected?: boolean;
  /** La fila que enseña el panel de detalle. */
  chosen?: boolean;
  /** Atributos que dicen qué objeto es la fila (para los gestos y para marcar en ella los cambios propuestos). */
  mark?: object;
  /** Lo que lleva al final en vez del botón «⋯». */
  more?: React.ReactNode;
  /** Lo que se propone cambiar, por campo. */
  now?: Record<string, Change>;
}) {
  const wide = useWide();
  const names = tags?.map((t) => t.name).join(', ') ?? '';
  const under = now.place ?? now.note ?? now.tags;
  return (
    <Pressable
      {...merge(mark, 'lookRow')}
      {...(onOpen ? { onDoubleClick: onOpen, onKeyDown: (e: { key: string }) => { if (e.key === 'Enter') onOpen(); } } as object : {})}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      accessibilityRole={selected === undefined ? undefined : 'checkbox'}
      accessibilityState={selected === undefined ? (chosen === undefined ? undefined : { selected: chosen }) : { checked: selected }}
      accessibilityLabel={selected === undefined ? undefined : title}
      style={styles.row}
    >
      {selected !== undefined ? <Ionicons name={selected ? 'checkbox' : 'square-outline'} size={wide ? 17 : 22} color={selected ? colors.accent2 : colors.textDim} /> : null}
      {photoUri ? <Image source={{ uri: photoUri }} style={wide ? styles.thumb : styles.thumbBig} contentFit="cover" />
        : <View style={wide ? styles.thumb : styles.thumbBig}><Ionicons name="cube-outline" size={wide ? 15 : 18} color={colors.textDim} /></View>}
      <View style={wide ? styles.oneLine : styles.twoLines}>
        <View style={wide ? styles.nameWide : styles.name}>
          <Now change={now[''] ? { ...now[''], before: title, after: '' } : now.name} style={styles.title}>{title}</Now>
          {now.quantity ? <Now change={now.quantity} style={styles.dim} /> : quantity && quantity > 1 ? <Text style={styles.dim}>×{quantity}</Text> : null}
          {favorite ? <Ionicons name="star" size={12} color={colors.textDim} accessibilityLabel={tr('Favorito', 'Favourite')} /> : null}
        </View>
        {wide ? <>
          <Now change={under} style={[styles.dim, styles.place]}>{subtitle ?? ''}</Now>
          {tags ? <Text style={[styles.dim, styles.tags]} numberOfLines={1}>{names}</Text> : null}
        </> : under ? <Now change={under} style={styles.dim} /> : subtitle || names ? <Text style={styles.dim} numberOfLines={1}>{[subtitle, names].filter(Boolean).join(', ')}</Text> : null}
      </View>
      {more ?? (selected === undefined && onMore ? (
        <Pressable onPress={(e) => { e.stopPropagation?.(); onMore(); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr(`Acciones de ${title}`, `Actions for ${title}`)} style={[styles.more, !wide && styles.moreBig]} {...({ dataSet: { lookMore: '' } } as object)}>
          <Ionicons name="ellipsis-horizontal" size={16} color={colors.textMid} />
        </Pressable>
      ) : null)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(2.5), minHeight: size.row, paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  thumb: { width: 22, height: 22, borderRadius: 3, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbBig: { width: 34, height: 34, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: colors.surface2 },
  oneLine: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space(3), minWidth: 0 },
  twoLines: { flex: 1, minWidth: 0, paddingVertical: 6, gap: 1 },
  name: { flexDirection: 'row', alignItems: 'center', gap: space(1.5), flexShrink: 1, flexGrow: 1, minWidth: 0 },
  nameWide: { flexDirection: 'row', alignItems: 'center', gap: space(1.5), flex: 5, minWidth: 0 },
  title: { color: colors.text, fontSize: type.f2, fontWeight: '500', flexShrink: 1 },
  dim: { color: colors.textDim, fontSize: type.f1 },
  place: { flex: 5, minWidth: 0 },
  tags: { flex: 2, minWidth: 0 },
  moreBig: { width: 44, height: 44, marginRight: -10 },
  more: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
});
