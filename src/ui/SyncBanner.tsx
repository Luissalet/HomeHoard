// Franja que avisa cuando la web ha perdido la conexión con el ordenador: se sigue trabajando con la copia local.
import { tr } from '../i18n';
import { Ionicons } from './Icon';
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { getServerSync } from '../db/serverSync';
import { useSyncStatus } from '../db/useSync';
import { colors, space, type } from '../theme';

export function SyncBanner() {
  const status = useSyncStatus();
  if (status.mode !== 'offline') return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={tr('Reintentar conexión con el ordenador', 'Retry the connection to the computer')} style={styles.banner}
      onPress={() => { void getServerSync()?.pull(true); }}>
      <Ionicons name="cloud-offline-outline" size={16} color={colors.text} />
      <Text style={styles.text}>
        {tr('Sin conexión con el ordenador. Lo que cambies se guarda aquí y se envía al volver.', 'No connection to the computer. Your changes are kept here and sent when it is back.')}{status.pending ? tr(` Hay ${status.pending} sin enviar.`, ` ${status.pending} not sent yet.`) : ''}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingHorizontal: space(4), paddingVertical: space(2), backgroundColor: colors.litSoft },
  text: { color: colors.text, fontSize: type.f2, flex: 1 },
});
