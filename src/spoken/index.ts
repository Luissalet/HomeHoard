// Lo que Babel usa cuando un elemento lleva `key` después de `{...props}`.
import { createElement as make } from 'react';
import { spoken } from './say';

export const createElement = ((type: Parameters<typeof make>[0], props: Record<string, unknown> | null, ...children: unknown[]) => {
  const shown = spoken({ ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) });
  return make(type, shown);
}) as unknown as typeof make;
