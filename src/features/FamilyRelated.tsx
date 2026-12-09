import React from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import type { ID } from '../db/types';

// The native app keeps its own inventory and renders family references as selectable text.
export function FamilyRelated(_props: { itemId: ID; onCount?: (count: number | null) => void }) {
  return null;
}

export function FamilyRelatedJump(_props: { count: number | null }) {
  return null;
}

export function FamilyRef({ value, style }: { value: string; style?: StyleProp<TextStyle> }) {
  return <Text style={style} selectable>{value}</Text>;
}
