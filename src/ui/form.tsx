// Piezas pequeñas de formulario y etiquetas de estado usadas por la ficha y el mantenimiento.
import React from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { colors, radius, size, space, type, web } from '../theme';
import { Input } from './components';

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: React.ReactNode }) {
  return (
    <View style={{ gap: space(1) }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function TextField({ label, value, onChange, placeholder, hint, error, keyboard, multiline, testID }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  keyboard?: 'default' | 'numeric' | 'decimal-pad' | 'url';
  multiline?: boolean;
  testID?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <Input value={value} onChangeText={onChange} placeholder={placeholder} keyboardType={keyboard ?? 'default'} multiline={multiline} accessibilityLabel={label} testID={testID} />
    </Field>
  );
}

export type Tone = 'danger' | 'warn' | 'good' | 'info' | 'dim';
const TONE: Record<Tone, string> = { danger: colors.danger, warn: colors.warn, good: colors.good, info: colors.textMid, dim: colors.textDim };

export function Badge({ label, tone = 'dim', style }: { label: string; tone?: Tone; style?: ViewStyle }) {
  return <View style={[styles.badge, style]}><Text style={[styles.badgeText, { color: TONE[tone] }]}>{label}</Text></View>;
}

export function Segmented<T extends string | number>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <View style={styles.segRow}>
      {options.map((o) => (
        <Pressable key={String(o.key)} accessibilityRole="button" accessibilityState={{ selected: value === o.key }} onPress={() => onChange(o.key)} style={[styles.seg, value === o.key && styles.segSel]}>
          <Text style={[styles.segText, value === o.key && { color: colors.text }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.textDim, fontSize: type.f1 },
  hint: { color: colors.textDim, fontSize: type.f1 },
  error: { color: colors.danger, fontSize: type.f1, fontWeight: '500' },
  badge: { borderRadius: radius.sm, paddingHorizontal: 5, minHeight: 18, justifyContent: 'center', backgroundColor: colors.surface2, alignSelf: 'flex-start' },
  badgeText: { fontSize: type.f1, fontWeight: '500' },
  segRow: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'flex-start', borderRadius: radius.md, padding: 1, backgroundColor: colors.sunken, ...web({ boxShadow: 'inset 0 0 0 1px var(--hoard-linea)' }) },
  seg: { minHeight: size.control, justifyContent: 'center', paddingHorizontal: space(2.5), borderRadius: 5 },
  segSel: { backgroundColor: colors.key, ...web({ boxShadow: 'inset 0 1px 0 var(--hoard-filo), 0 0 0 1px var(--hoard-borde)' }) },
  segText: { color: colors.textMid, fontSize: type.f2, fontWeight: '500' },
});
