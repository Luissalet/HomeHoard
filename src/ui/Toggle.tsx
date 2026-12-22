// Un interruptor con los colores del tema (el del sistema trae los suyos).
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, web } from '../theme';

export function Toggle({ value, onChange, label, disabled }: { value: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: value, disabled: !!disabled }} accessibilityLabel={label} disabled={disabled} hitSlop={10} onPress={() => onChange(!value)}
      style={[styles.track, value && styles.on, disabled && { opacity: 0.5 }]}>
      <View style={[styles.knob, value ? styles.knobOn : null]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: 34, height: 20, borderRadius: 10, padding: 2, backgroundColor: colors.sunken, ...web({ boxShadow: 'inset 0 0 0 1px var(--hoard-linea)' }) },
  on: { backgroundColor: colors.accent2 },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.textDim },
  knobOn: { backgroundColor: colors.onAccent, marginLeft: 14 },
});
