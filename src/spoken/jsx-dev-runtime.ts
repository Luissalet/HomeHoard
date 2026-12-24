import * as dev from 'react/jsx-dev-runtime';
import { spoken } from './say';

const make = (dev as unknown as { jsxDEV: (...args: unknown[]) => unknown }).jsxDEV;

export const Fragment = dev.Fragment;
export const jsxDEV = (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => make(type, spoken(props), ...rest);
