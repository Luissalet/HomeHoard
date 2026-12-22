import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { getServerSync } from '../db/serverSync';
import type { ID } from '../db/types';
import { useSyncStatus } from '../db/useSync';
import { colors } from '../theme';
import {
  containsFamilyRef, FAMILY_LINKS_SCRIPT, FAMILY_OPEN_PATH, FAMILY_RELATED_PATH, FAMILY_RELATED_SCRIPT,
  familyLanguage, familyText, itemUri,
} from './familyUri';

const scripts = new Map<string, Promise<boolean>>();
function load(src: string): Promise<boolean> {
  const running = scripts.get(src);
  if (running) return running;
  const promise = new Promise<boolean>((resolve) => {
    const tag = document.createElement('script');
    tag.type = 'module';
    tag.src = src;
    tag.onload = () => resolve(true);
    tag.onerror = () => { scripts.delete(src); tag.remove(); resolve(false); };
    document.head.appendChild(tag);
  });
  scripts.set(src, promise);
  return promise;
}

const familyTheme = (): Record<string, string> => ({
  '--hoard-accent': colors.accent, '--hoard-accent-soft': colors.surface2, '--hoard-accent-line': colors.border,
  '--hoard-text': colors.text, '--hoard-text-dim': colors.textDim, '--hoard-text-muted': colors.textDim,
  '--hoard-border': colors.border, '--hoard-surface': colors.surface, '--hoard-elevated': colors.surface, '--hoard-hover': colors.surface2,
});

function useServerBase() {
  const sync = useSyncStatus();
  return sync.mode === 'online' ? getServerSync()?.url('') ?? null : null;
}

type LinkHandle = {
  open: (anchor: HTMLAnchorElement, options: { tab: boolean }) => Promise<void>;
  disconnect: () => void;
};
type LinksWindow = Window & {
  hoardLinks?: { enhance: (root: HTMLElement, options: { endpoint: string; lang: string }) => LinkHandle };
};

function language() {
  return familyLanguage(typeof document === 'undefined' ? undefined : document.documentElement.lang);
}

export function FamilyRelatedJump({ count }: { count: number | null }) {
  const base = useServerBase();
  if (!base) return null;
  const label = familyText[language()].related;
  return <a href="#family-related" style={{ color: colors.accent, font: '600 13px system-ui' }} onClick={(event) => {
    const section = document.getElementById('family-related');
    if (!section) return;
    event.preventDefault();
    section.scrollIntoView({ block: 'center', behavior: 'instant' });
    section.focus({ preventScroll: true });
  }}>{count == null ? label : `${label} (${count})`}</a>;
}

export function FamilyRelated({ itemId, onCount }: { itemId: ID; onCount?: (count: number | null) => void }) {
  const base = useServerBase();
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);
  const lang = language();

  useEffect(() => {
    if (!base) return;
    let cancelled = false;
    setReady(false);
    setFailed(false);
    void Promise.all([load(base + FAMILY_RELATED_SCRIPT), load(base + FAMILY_LINKS_SCRIPT)]).then((results) => {
      if (cancelled) return;
      const loaded = results.every(Boolean);
      setReady(loaded);
      setFailed(!loaded);
    });
    return () => { cancelled = true; };
  }, [base]);

  useEffect(() => {
    const node = host.current;
    if (!base || !node || !ready) return;
    const linkHandle = (window as LinksWindow).hoardLinks?.enhance(node, { endpoint: base + FAMILY_OPEN_PATH, lang });
    let timer: ReturnType<typeof setTimeout>;
    const onState = (event: Event) => {
      const state = (event as CustomEvent<{ state: string; count?: number }>).detail;
      clearTimeout(timer);
      setSlow(false);
      if (state.state === 'loading') {
        onCount?.(null);
        timer = setTimeout(() => setSlow(true), 1500);
      } else if (state.state === 'ready') {
        const widget = event.target as HTMLElement;
        onCount?.(state.count ?? widget.shadowRoot?.querySelectorAll('a[data-uri]').length ?? null);
      } else if (state.state === 'empty') {
        onCount?.(0);
      } else {
        onCount?.(null);
      }
    };
    const open = (event: MouseEvent) => {
      const anchor = event.composedPath().find((part): part is HTMLAnchorElement =>
        part instanceof HTMLAnchorElement && !!part.dataset.uri);
      if (!anchor || event.button > 1 || !linkHandle) return;
      event.preventDefault();
      event.stopPropagation();
      anchor.setAttribute('data-hoard-uri', anchor.dataset.uri!);
      // The earlier shared element does not expose a locator on the anchor.
      const widget = node.querySelector('hoard-related') as (HTMLElement & {
        _data?: { items?: Array<{ uri: string; locator?: string }> };
      }) | null;
      const locator = anchor.dataset.locator ?? widget?._data?.items?.find((item) => item.uri === anchor.dataset.uri)?.locator;
      if (locator) anchor.setAttribute('data-hoard-locator', locator);
      void linkHandle.open(anchor, { tab: event.button === 1 || event.ctrlKey || event.metaKey });
    };
    node.addEventListener('hoard-related-state', onState);
    node.addEventListener('click', open, true);
    node.addEventListener('auxclick', open, true);
    return () => {
      clearTimeout(timer);
      node.removeEventListener('hoard-related-state', onState);
      node.removeEventListener('click', open, true);
      node.removeEventListener('auxclick', open, true);
      linkHandle?.disconnect();
    };
  }, [base, lang, onCount, ready]);

  if (!base) return null;
  return <div id="family-related" ref={host} tabIndex={-1}
    style={{ minHeight: 40, marginBottom: 72, minWidth: 0, ...familyTheme() }}>
    {ready ? React.createElement('hoard-related', {
      uri: itemUri(itemId), endpoint: base + FAMILY_RELATED_PATH, lang, limit: '6',
    }) : null}
    {slow || failed ? <div role="status" style={{ color: colors.textDim, font: '14px system-ui' }}>
      {failed ? familyText[lang].error : familyText[lang].slow}
    </div> : null}
  </div>;
}

export function FamilyRef({ value, style }: { value: string; style?: StyleProp<TextStyle> }) {
  const base = useServerBase();
  const script = base && containsFamilyRef(value) ? base + FAMILY_LINKS_SCRIPT : null;
  useEffect(() => { if (script) void load(script); }, [script]);
  if (!script) return <Text style={style} selectable>{value}</Text>;
  return React.createElement('hoard-links', { key: value, endpoint: base + FAMILY_OPEN_PATH, lang: language(), style: {
    ...StyleSheet.flatten(style), flex: 1, minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', ...familyTheme(),
  } }, value);
}
