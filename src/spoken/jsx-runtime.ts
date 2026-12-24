import { Fragment, jsx as make, jsxs as makeAll } from 'react/jsx-runtime';
import { spoken } from './say';

export { Fragment };
export type { JSX } from 'react/jsx-runtime';

export const jsx: typeof make = (type, props, key) => make(type, spoken(props as Record<string, unknown>), key);
export const jsxs: typeof makeAll = (type, props, key) => makeAll(type, spoken(props as Record<string, unknown>), key);
