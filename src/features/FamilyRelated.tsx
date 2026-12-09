// «Relacionado en la familia» y los «enlaces de la familia» viven en la web que sirve el ordenador (ver
// FamilyRelated.web.tsx). En el móvil, que guarda su copia en el propio dispositivo, no se pregunta nada: la
// referencia se enseña como texto.
import React from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import type { ID } from '../db/types';

export function FamilyRelated(_props: { itemId: ID }) {
  return null;
}

export function FamilyRef({ value, style }: { value: string; style?: StyleProp<TextStyle> }) {
  return <Text style={style} selectable>{value}</Text>;
}