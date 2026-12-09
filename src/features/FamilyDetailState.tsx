import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, space } from '../theme';
import { Button, EmptyState } from '../ui/components';
import { familyLanguage, familyText } from './familyUri';

export function FamilyDetailState({ retry, back, missingLabel }: {
  retry?: () => void;
  back: () => void;
  missingLabel?: string;
}) {
  const copy = familyText[familyLanguage(typeof document === 'undefined' ? undefined : document.documentElement.lang)];
  return <View style={styles.state} accessibilityLiveRegion="polite">
    <EmptyState icon="alert-circle-outline" title={retry ? copy.error : missingLabel ?? copy.missing} />
    {retry ? <Button label={copy.retry} onPress={retry} /> : null}
    <Button label={copy.back} variant="ghost" onPress={back} />
  </View>;
}

const styles = StyleSheet.create({
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space(3), padding: space(5), backgroundColor: colors.bg },
});
