// Los cambios que un agente propone para un objeto, un sitio o la casa, con conservar y descartar.
// El elemento es de la biblioteca de la familia y lo sirve el ordenador (docs/commons/proposals.md del Hub).
import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { getServerSync } from '../db/serverSync';
import { useSyncStatus } from '../db/useSync';
import { english } from '../i18n';
import { colors } from '../theme';

const PATH = '/api/family/proposals';
let script: Promise<boolean> | null = null;
function load(src: string): Promise<boolean> {
  script ??= new Promise<boolean>((resolve) => {
    const tag = document.createElement('script');
    tag.type = 'module';
    tag.src = src;
    tag.onload = () => resolve(true);
    tag.onerror = () => { script = null; tag.remove(); resolve(false); };
    document.head.appendChild(tag);
  });
  return script;
}

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const look: Record<string, string> = {
  fontFamily: FONT,
  '--hoard-sans': FONT, '--hoard-accent': colors.accent, '--hoard-text': colors.text, '--hoard-text-dim': colors.textDim, '--hoard-text-muted': colors.textDim,
  '--hoard-border': colors.border, '--hoard-surface': colors.surface, '--hoard-elevated': colors.surface, '--hoard-hover': colors.surface2,
  '--hoard-success': colors.good, '--hoard-warning': colors.warn, '--hoard-danger': colors.danger,
};

export function Proposals({ uri }: { uri: string }) {
  const sync = useSyncStatus();
  const qc = useQueryClient();
  const [ready, setReady] = useState(false);
  const base = sync.mode === 'online' ? getServerSync()?.url('') ?? null : null;

  useEffect(() => {
    if (base === null) return;
    let alive = true;
    void load(base + PATH + '.js').then((ok) => { if (alive) setReady(ok); });
    const reload = () => { void getServerSync()?.pull().then(() => qc.invalidateQueries()); };
    document.addEventListener('hoard-proposal-applied', reload);
    return () => { alive = false; document.removeEventListener('hoard-proposal-applied', reload); };
  }, [base, qc]);

  if (base === null || !ready) return null;
  return React.createElement('hoard-proposal', { uri, endpoint: base + PATH, lang: english ? 'en' : 'es', style: look });
}
