// Los cambios que un agente propone para un objeto o un sitio, marcados donde van, con conservar y descartar.
// El elemento y sus reglas son de la biblioteca de la familia (docs/commons/proposals.md del Hub).
import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getServerSync } from '../db/serverSync';
import { useSyncStatus } from '../db/useSync';
import { familyLanguage } from './familyUri';
import { familyTheme, loadModule } from './familyElements';
import type { Change, Piece } from './Proposals.tsx';

const SCRIPT = '/api/family/proposals.js';
const ENDPOINT = '/api/family/proposals';

type Store = { changes: (Change & { status: string })[]; subscribe: (fn: () => void) => () => void };
type Api = { store: (uri: string, options: { endpoint: string }) => Store; words: (before: string, after: string) => Piece[]; watch: (root: HTMLElement, options: { uri: string; endpoint: string; lang: string }) => { disconnect: () => void } };

export const placeUri = (kind: 'item' | 'room' | 'container' | 'task' | 'kit' | 'home', id: string): string => `hoard://homehoard/${kind}/${encodeURIComponent(id)}`;

/** Atributos de lo que un cambio puede tocar: su sitio dentro de la cosa y, en una lista, qué cosa es la fila. */
export const proposed = (path: string, uri?: string): object => ({ dataSet: { proposalPath: path, ...(uri ? { proposalUri: uri } : {}) } });

// Lo que espera en las páginas abiertas. Las pantallas lo pintan en su sitio: el valor de ahora tachado y el nuevo al lado.
const open = new Set<Store>();
const readers = new Set<() => void>();
let waiting: Change[] = [];
function gather() {
  const all = new Map<string, Change>();
  for (const store of open) for (const c of store.changes) if ((c.status === 'pending' || c.status === 'stale') && c.op !== 'call') all.set(c.id, c);
  const next = [...all.values()];
  if (next.length === waiting.length && next.every((c, i) => c === waiting[i])) return;
  waiting = next;
  for (const tell of readers) tell();
}
const listen = (tell: () => void) => { readers.add(tell); return () => { readers.delete(tell); }; };
export const useChanges = (): Change[] => useSyncExternalStore(listen, () => waiting);
export const pieces = (before: string, after: string): Piece[] =>
  (window as Window & { hoardProposals?: Api }).hoardProposals?.words(before, after) ?? [{ type: 'del', text: before }, { type: 'ins', text: after }];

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
    const store = api.store(uri, { endpoint: base + ENDPOINT });
    open.add(store);
    const stop = store.subscribe(gather);
    gather();
    const reload = () => { void getServerSync()?.pull().then(() => qc.invalidateQueries()); };
    document.addEventListener('hoard-proposal-applied', reload);
    return () => { stop(); open.delete(store); gather(); handle.disconnect(); document.removeEventListener('hoard-proposal-applied', reload); };
  }, [base, lang, qc, ready, uri]);

  if (base === null) return null;
  return <div ref={host} style={familyTheme()}>{ready ? React.createElement('hoard-proposal', { uri, endpoint: base + ENDPOINT, lang, brief: '' }) : null}</div>;
}
