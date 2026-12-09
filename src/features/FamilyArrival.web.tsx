import React, { useEffect, useRef, useState } from 'react';
import { colors } from '../theme';
import type { FamilyArrivalProps } from './FamilyArrival';
import { familyLanguage, familyText } from './familyUri';

export function FamilyArrival({ active, title, children }: FamilyArrivalProps) {
  const target = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const node = target.current;
    if (!active || !node) {
      setMarked(false);
      setAnnouncement('');
      return;
    }
    const frame = requestAnimationFrame(() => {
      const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      node.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'instant' : 'smooth' });
      node.focus({ preventScroll: true });
      setMarked(true);
      setAnnouncement(familyText[familyLanguage(document.documentElement.lang)].arrived + title);
    });
    const timer = setTimeout(() => setMarked(false), 4000);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [active, title]);

  if (!active) return <>{children}</>;

  return <>
    <div ref={target} tabIndex={active ? -1 : undefined} aria-label={active ? title : undefined}
      role={active ? 'group' : undefined} data-hoard-arrived={active && marked ? '' : undefined}
      style={{ minWidth: 0, outline: active && marked ? '2px solid ' + colors.accent : undefined, outlineOffset: 4, borderRadius: 4 }}>
      {children}
    </div>
    <div role="status" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
      {announcement}
    </div>
  </>;
}
