// Estado de la sincronización con el ordenador para la interfaz.
import { tr } from '../i18n';
import { useEffect, useState } from 'react';
import { getServerSync, type SyncStatus } from './serverSync';

const OFF: SyncStatus = { mode: 'off', base: null, version: null, lastSync: null, pending: 0, error: null };

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>(() => getServerSync()?.status ?? OFF);
  useEffect(() => {
    const sync = getServerSync();
    if (!sync) return;
    return sync.subscribe(setStatus);
  }, []);
  return status;
}

export const SYNC_LABEL: Record<SyncStatus['mode'], string> = {
  off: tr('Solo en este dispositivo', 'Only on this device'),
  connecting: tr('Conectando con el ordenador…', 'Connecting to the computer…'),
  online: tr('Guardado en el ordenador', 'Saved on the computer'),
  offline: tr('Sin conexión con el ordenador', 'No connection to the computer'),
  demo: tr('Casa de ejemplo: no se guarda en el ordenador', 'Example home: not saved on the computer'),
};
