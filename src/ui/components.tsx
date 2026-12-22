import { Ionicons } from './Icon';
import React, { createContext, useContext } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { colors, radius, size, space, type, web } from '../theme';

type IconName = keyof typeof Ionicons.glyphMap;
const look = (name: string): object => ({ dataSet: { [name]: '' } });
const KEY = web({ backgroundImage: 'linear-gradient(var(--hoard-tecla-alta), var(--hoard-tecla))', boxShadow: 'inset 0 1px 0 var(--hoard-filo), 0 0 0 1px var(--hoard-borde), var(--hoard-s1)' });
const LIT = web({ backgroundImage: 'radial-gradient(120% 130% at 50% 0, #ffe2a0, transparent 62%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.6), 0 0 0 1px rgba(0,0,0,.5), var(--hoard-luz)' });
const OFF = web({ backgroundImage: 'none', boxShadow: '0 0 0 1px var(--hoard-linea)' });

/** Un bloque de contenido: separado por una línea, sin caja. */
export function Card({ children, onPress, style }: { children: React.ReactNode; onPress?: () => void; style?: ViewStyle }) {
  const content = <View style={[styles.card, style]}>{children}</View>;
  return onPress ? <Pressable onPress={onPress} {...look('lookRow')}>{content}</Pressable> : content;
}

export function Row({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

export function Chip({ label, color, selected, onPress }: { label: string; color?: string | null; selected?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!selected }} style={[styles.chip, selected && styles.chipOn]} {...look('lookKey')}>
      {color ? <View style={[styles.dot, { backgroundColor: color }]} {...({ dataSet: { look: 'data' } } as object)} /> : null}
      <Text style={[styles.chipText, selected && { color: colors.lit }]}>{label}</Text>
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text style={styles.section} accessibilityRole="header">{children}</Text>;
}

export function EmptyState({ title, subtitle, children }: { icon?: IconName; title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {subtitle ? <Text style={styles.emptySub}>{subtitle}</Text> : null}
      {children}
    </View>
  );
}

/** Dentro de un bloque con margen las filas no ponen el suyo. */
export const Inset = createContext(false);

/** Una fila que lleva a otro sitio: icono, nombre, algo sobre ello (solo si cabe) y un dato a la derecha. */
export function NavRow({ icon, title, about, subtitle, warn, onPress, onOpen, mark, right, selected }: {
  icon?: IconName; title: string; about?: string; subtitle?: string; warn?: boolean; onPress: () => void; onOpen?: () => void; mark?: object; right?: React.ReactNode; selected?: boolean;
}) {
  const inset = useContext(Inset);
  return (
    <Pressable {...mark} {...(onOpen ? { onDoubleClick: onOpen } as object : {})} onPress={onPress} accessibilityRole="button" accessibilityState={selected === undefined ? undefined : { selected }}
      style={[styles.navRow, inset && { paddingHorizontal: 0 }]} {...merge(mark, 'lookRow')}>
      {icon ? <Ionicons name={icon} size={16} color={colors.textDim} /> : null}
      <Text style={[styles.navTitle, about !== undefined && styles.navNamed]} numberOfLines={1}>{title}</Text>
      {about !== undefined ? <Text style={styles.navAbout} numberOfLines={1}>{about}</Text> : null}
      {subtitle ? <Text style={[styles.navSub, warn && { color: colors.danger }]} numberOfLines={1}>{subtitle}</Text> : null}
      {right}
    </Pressable>
  );
}

/** Junta los `dataSet` de una marca y de un aspecto (el segundo no puede borrar al primero). */
export const merge = (mark: object | undefined, name: string): object => ({ dataSet: { ...((mark as { dataSet?: object } | undefined)?.dataSet ?? {}), [name]: '' } });

export function Input(props: TextInputProps) {
  return <TextInput placeholderTextColor={colors.textDim} {...props} style={[styles.input, props.multiline && styles.area, props.style]} />;
}

export function Button({ label, name, onPress, disabled = false, variant = 'primary', icon, small }: {
  label: string; /** Lo que lee un lector de pantalla si la etiqueta no basta. */ name?: string; onPress: () => void; disabled?: boolean; variant?: 'primary' | 'ghost' | 'danger'; icon?: IconName; small?: boolean;
}) {
  const ink = disabled ? colors.textOff : variant === 'primary' ? colors.onAccent : variant === 'danger' ? colors.danger : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={disabled} onPress={onPress} {...look('lookKey')}
      style={({ pressed }) => [styles.btn, small && styles.small, KEY, variant === 'primary' && styles.primary, variant === 'primary' && LIT, disabled && styles.off, disabled && OFF, pressed && { opacity: 0.85 }]}>
      {icon ? <Ionicons name={icon} size={15} color={ink} /> : null}
      <Text style={[styles.btnText, variant === 'primary' && !disabled && { fontWeight: '600' }, { color: ink }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** Un botón de solo icono, plano. */
export function IconButton({ icon, label, onPress, color, disabled }: { icon: IconName; label: string; onPress: () => void; color?: string; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={styles.icon} {...({ dataSet: { lookRow: '' }, title: label } as object)}>
      <Ionicons name={icon} size={17} color={disabled ? colors.textOff : color ?? colors.textMid} />
    </Pressable>
  );
}

/** Una fila con casilla. */
export function CheckRow({ title, subtitle, checked, onPress, disabled }: { title: string; subtitle?: string; checked: boolean; onPress: () => void; disabled?: boolean }) {
  const inset = useContext(Inset);
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled: !!disabled }} accessibilityLabel={title} disabled={disabled} onPress={onPress} style={[styles.navRow, inset && { paddingHorizontal: 0 }]} {...look('lookRow')}>
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={17} color={checked ? colors.accent2 : colors.textDim} />
      <Text style={styles.navTitle} numberOfLines={1}>{title}</Text>
      {subtitle ? <Text style={styles.navSub} numberOfLines={1}>{subtitle}</Text> : null}
    </Pressable>
  );
}

/** Cantidad con − y +. */
export function Stepper({ value, onChange, min = 1, label }: { value: number; onChange: (n: number) => void; min?: number; label: string }) {
  return (
    <View style={[styles.stepper, KEY]} accessibilityLabel={label}>
      <Pressable accessibilityRole="button" accessibilityLabel="−" disabled={value <= min} onPress={() => onChange(Math.max(min, value - 1))} style={styles.step} {...look('lookRow')}><Ionicons name="remove" size={15} color={value <= min ? colors.textOff : colors.text} /></Pressable>
      <Text style={styles.stepN}>{value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="+" onPress={() => onChange(value + 1)} style={styles.step} {...look('lookRow')}><Ionicons name="add" size={15} color={colors.text} /></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: space(3), borderBottomWidth: 1, borderBottomColor: colors.border, gap: space(2) },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space(1.5), minHeight: size.control, paddingHorizontal: space(2.25), borderRadius: radius.sm, backgroundColor: colors.surface2 },
  chipOn: { backgroundColor: colors.litSoft },
  chipText: { color: colors.textMid, fontSize: type.f2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  section: { color: colors.text, fontSize: type.f2, fontWeight: '600', marginTop: space(3), marginBottom: space(1) },
  empty: { padding: space(6), gap: space(1.5), alignItems: 'flex-start' },
  emptyTitle: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  emptySub: { color: colors.textDim, fontSize: type.f2, maxWidth: 460, lineHeight: 20 },
  input: { backgroundColor: colors.sunken, borderRadius: radius.md, color: colors.text, paddingHorizontal: 9, paddingVertical: 0, height: size.control, fontSize: type.f2, minWidth: 0, ...web({ boxShadow: 'inset 0 0 0 1px var(--hoard-linea), 0 1px 0 var(--hoard-linea-suave)' }) },
  area: { height: undefined, minHeight: 76, paddingVertical: 7, lineHeight: 19, textAlignVertical: 'top' },
  btn: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', gap: 6, height: size.control, paddingHorizontal: 11, borderRadius: radius.md, backgroundColor: colors.key },
  small: { ...web({ height: 'max(24px, calc(var(--hoard-alto) - 4px))' }), paddingHorizontal: 8 },
  primary: { backgroundColor: colors.accent2 },
  off: { backgroundColor: 'transparent' },
  btnText: { fontSize: type.f2, fontWeight: '500' },
  icon: { width: size.control, height: size.control, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: space(2.5), minHeight: size.row, paddingHorizontal: space(3), borderBottomWidth: 1, borderBottomColor: colors.border },
  navTitle: { color: colors.text, fontSize: type.f2, flexShrink: 1, flexGrow: 1 },
  navNamed: { flexGrow: 0, flexShrink: 0, width: 168 },
  navAbout: { flex: 1, minWidth: 0, color: colors.textDim, fontSize: type.f2 },
  navSub: { color: colors.textDim, fontSize: type.f1 },
  stepper: { flexDirection: 'row', alignItems: 'center', height: size.control, borderRadius: radius.md, backgroundColor: colors.key, alignSelf: 'flex-start' },
  step: { width: size.control, height: '100%', alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  stepN: { minWidth: 26, textAlign: 'center', color: colors.text, fontSize: type.f2, fontWeight: '500' },
});
