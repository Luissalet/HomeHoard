import React, { useState } from 'react';
import { Text } from 'react-native';
import { colors } from '../theme';
import { Button } from '../ui/components';

export function CopyFamilyLink({ link, label, english }: { link: string; label: string; english: boolean }) {
  const [last, setLast] = useState<{ link: string; copied: boolean }>();
  const copy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        setLast({ link, copied: true });
        return;
      }
    } catch { /* Leave a selectable address available. */ }
    setLast({ link, copied: false });
  };
  return <>
    <Button label={label} variant="ghost" onPress={() => void copy()} />
    {last?.link === link ? last.copied
      ? <Text style={{ color: colors.textDim }} accessibilityLiveRegion="polite">{english ? 'Link copied.' : 'Enlace copiado.'}</Text>
      : <Text style={{ color: colors.textDim }} selectable>{link}</Text>
      : null}
  </>;
}
