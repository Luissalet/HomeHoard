import { tr } from '../src/i18n';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Stack, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { useData } from '../src/db/provider';
import { useSyncStatus } from '../src/db/useSync';
import { labelPage, parseLabel } from '../src/features/qrPayload';
import { colors, space, type } from '../src/theme';
import { Button } from '../src/ui/components';

export default function ScanScreen() {
  const router = useRouter();
  const data = useData();
  const [permission, requestPermission] = useCameraPermissions();
  const [message, setMessage] = useState(tr('Apunta a una etiqueta de HomeHoard.', 'Point at a HomeHoard label.'));
  const busy = useRef(false);
  const sync = useSyncStatus();
  // Con el servidor delante, su lector entiende todas las etiquetas, también las pequeñas.
  const served = Platform.OS === 'web' && sync.mode === 'online';
  useEffect(() => { if (served) window.location.replace(`${sync.base || ''}/t/`); }, [served, sync.base]);

  async function openLabel(raw: string) {
    if (busy.current) return;
    busy.current = true;
    try {
      const page = labelPage(raw);
      if (page) {
        await Linking.openURL(page);
        return;
      }
      const label = parseLabel(raw);
      if (!label) {
        setMessage(tr('Este QR no es una etiqueta de HomeHoard.', 'This QR code is not a HomeHoard label.'));
        return;
      }
      const found = label.kind === 'container' ? await data.getContainer(label.id) : await data.getItem(label.id);
      if (!found) {
        setMessage(tr('La etiqueta apunta a un objeto que ya no está en este inventario.', 'The label points to an item that is no longer in this inventory.'));
        return;
      }
      router.replace(`/${label.kind}/${label.id}`);
    } catch {
      setMessage(tr('No se pudo abrir la ficha. Inténtalo de nuevo.', 'The item could not be opened. Try again.'));
    } finally {
      setTimeout(() => { busy.current = false; }, 1200);
    }
  }

  return (
    <View style={styles.wrap}>
      {permission?.granted ? (
        <CameraView
          style={styles.camera}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data: value }) => { void openLabel(value); }}
        />
      ) : (
        <View style={styles.permission}>
          <Text style={styles.text}>{tr('La cámara se usa solo para leer etiquetas QR de tu inventario.', 'The camera is only used to read the QR labels of your inventory.')}</Text>
          <Button label={tr('Abrir cámara', 'Open camera')} onPress={() => { void requestPermission(); }} />
        </View>
      )}
      <Text style={styles.message} accessibilityLiveRegion="polite">{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  camera: { flex: 1 },
  permission: { flex: 1, justifyContent: 'center', padding: space(5), gap: space(4) },
  text: { color: colors.text, fontSize: type.f2 },
  message: { color: colors.text, textAlign: 'center', padding: space(4) },
});
