// Los cambios que un agente propone para un objeto o un sitio, marcados donde van, con conservar y descartar.
// El elemento y sus reglas son de la biblioteca de la familia (docs/commons/proposals.md del Hub).
import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState } from 'react';
import { getServerSync } from '../db/serverSync';
import { useSyncStatus } from '../db/useSync';
import { familyLanguage } from './familyUri';
import { familyTheme, loadModule } from './familyElements';

const SCRIPT = '/api/family/proposals.js';
const ENDPOINT = '/api/family/proposals';

type Api = { watch: (root: HTMLElement, options: { uri: string; endpoint: string; lang: string }) => { disconnect: () => void } };

export const placeUri = (kind: 'item' | 'room' | 'container' | 'task' | 'kit', id: string): string => `hoard://homehoard/${kind}/${encodeURIComponent(id)}`;

/** Atributos de lo que un cambio puede tocar: su sitio dentro de la cosa y, en una lista, qué cosa es la fila. */
export const proposed = (path: string, uri?: string): object => ({ dataSet: { proposalPath: path, ...(uri ? { proposalUri: uri } : {}) } });

export function Proposals({ uri }: { uri: string }) {
  const sync = useSyncStatus();
  const qc = useQueryClient();
  const host = useRef<HTMLDivElement>(null);
  const base = sync.mode === 'online' ? getServerSync()?.url('') ?? null : null;
  const [ready, setReady] = useState(false);
  const lang = familyLanguage(document.documentElement.lang);

  useEffect(() => {
    if (base === null) return;
    let alive = true;
    void loadModule(base + SCRIPT).then((ok) => { if (alive) setReady(ok); });
    return () => { alive = false; };
  }, [base]);

  useEffect(() => {
    const root = host.current?.parentElement;
    const api = (window as Window & { hoardProposals?: Api }).hoardProposals;
    if (!ready || base === null || !root || !api) return;
    for (const [name, value] of Object.entries(familyTheme())) document.documentElement.style.setProperty(name, value);
    const handle = api.watch(root, { uri, endpoint: base + ENDPOINT, lang });
    const reload = () => { void getServerSync()?.pull().then(() => qc.invalidateQueries()); };
    document.addEventListener('hoard-proposal-applied', reload);
    return () => { handle.disconnect(); document.removeEventListener('hoard-proposal-applied', reload); };
  }, [base, lang, qc, ready, uri]);

  if (base === null) return null;
  return <div ref={host} style={familyTheme()}>{ready ? React.createElement('hoard-proposal', { uri, endpoint: base + ENDPOINT, lang, brief: '' }) : null}</div>;
}
