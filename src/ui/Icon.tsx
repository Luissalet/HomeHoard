// Los iconos son un carácter de una letra propia: sin esto, un lector de pantalla los lee y se cuelan en el nombre de los botones.
import Glyph from '@expo/vector-icons/Ionicons';
import React from 'react';

type Props = React.ComponentProps<typeof Glyph>;
export const Ionicons = Object.assign(
  (props: Props) => <Glyph {...(props.accessibilityLabel ? {} : ({ 'aria-hidden': true, importantForAccessibility: 'no' } as object))} {...props} />,
  { glyphMap: Glyph.glyphMap },
);
