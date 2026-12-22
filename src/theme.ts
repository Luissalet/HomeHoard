// Colores y medidas de Home. En la web son las variables del tema de la familia (public/hoard-theme.css), así que el paso de
// oscuro a claro es inmediato; en el móvil, sus mismos valores escritos aquí.
import { Platform, type TextStyle, type ViewStyle, useWindowDimensions } from 'react-native';
import { readThemePref, writeThemePref } from './themePref';

export type ThemeName = 'dark' | 'light';
const onWeb = Platform.OS === 'web';

const NATIVE = {
  dark: { bg: '#212120', sunken: '#191918', surface: '#2a2a29', surface2: '#30302f', key: '#3a3a39', chosen: '#3d3d3c', border: '#343433', line: '#121211', text: '#ecebe8', textMid: '#c2c1bd', textDim: '#acaba7', textOff: '#6d6d6a',
    accent: '#c2c1bd', accent2: '#ecb84f', onAccent: '#1d1503', lit: '#f0c672', litSoft: '#40372a', danger: '#e58b7b', onDanger: '#1d1503', good: '#8cc59d', warn: '#f0c672' },
  light: { bg: '#ecebe8', sunken: '#ffffff', surface: '#f6f5f3', surface2: '#e2e1de', key: '#fdfdfc', chosen: '#d9d8d4', border: '#d9d8d4', line: '#c4c3bf', text: '#1f1f1e', textMid: '#474744', textDim: '#5c5b57', textOff: '#92918c',
    accent: '#474744', accent2: '#e2a52f', onAccent: '#1d1503', lit: '#7b5200', litSoft: '#ecdfc2', danger: '#a12e1f', onDanger: '#ffffff', good: '#2f6b41', warn: '#7b5200' },
} as const;
const WEB = { bg: 'var(--hoard-base)', sunken: 'var(--hoard-campo)', surface: 'var(--hoard-alza)', surface2: 'var(--hoard-pasar)', key: 'var(--hoard-tecla)', chosen: 'var(--hoard-elegido)', border: 'var(--hoard-linea-suave)', line: 'var(--hoard-linea)',
  text: 'var(--hoard-tinta)', textMid: 'var(--hoard-tinta-2)', textDim: 'var(--hoard-tinta-3)', textOff: 'var(--hoard-tinta-off)', accent: 'var(--hoard-tinta-2)', accent2: 'var(--hoard-acento)', onAccent: 'var(--hoard-sobre-acento)',
  lit: 'var(--hoard-acento-tinta)', litSoft: 'var(--hoard-acento-velo)', danger: 'var(--hoard-peligro-tinta)', onDanger: 'var(--hoard-base)', good: 'var(--hoard-bien)', warn: 'var(--hoard-acento-tinta)' };

export type Palette = { [K in keyof (typeof NATIVE)['dark']]: string };

export let themeName: ThemeName = readThemePref() === 'light' ? 'light' : 'dark';
export const isDark = themeName === 'dark';
export const colors: Palette = onWeb ? WEB : { ...NATIVE[themeName] };

function paintPage(name: ThemeName) {
  document.documentElement.dataset.theme = name;
  document.documentElement.style.colorScheme = name;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', NATIVE[name].bg);
}
if (onWeb && typeof document !== 'undefined') paintPage(themeName);

/** Guarda el tema. En la web cambia en el momento; en el móvil, al volver a abrir la app. Devuelve si ya se ve. */
export function setTheme(name: ThemeName): boolean {
  writeThemePref(name);
  themeName = name;
  if (!onWeb || typeof document === 'undefined') return false;
  paintPage(name);
  return true;
}

const px = (variable: string, native: number): number => (onWeb ? (`var(${variable})` as unknown as number) : native);
/** Letra: los cinco tamaños de la familia. */
export const type = { f0: px('--hoard-f0', 12), f1: px('--hoard-f1', 13), f2: px('--hoard-f2', 15), f3: px('--hoard-f3', 17), f4: px('--hoard-f4', 20) };
/** Alto de un botón o un campo y de una fila; en el teléfono crecen hasta lo que pide un dedo. */
export const size = { control: px('--hoard-alto', 40), row: px('--home-fila', 48) };
export const fonts = { sans: onWeb ? 'var(--hoard-sans)' : undefined };
export const radius = { sm: 4, md: 6, lg: 9 };

/** Escala de espaciado en múltiplos de 4. */
export const space = (n: number): number => n * 4;

/** Estilo que solo entiende el navegador (sombras de tecla, cursor…). */
export const web = (style: object): ViewStyle & TextStyle => (onWeb ? style : {}) as ViewStyle & TextStyle;

export const WIDE = 860;
/** ¿Cabe el panel lateral al lado del contenido? */
export const useWide = (): boolean => useWindowDimensions().width >= WIDE;
