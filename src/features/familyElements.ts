// Los elementos web de la familia que sirve el ordenador: cargar su módulo una vez y darles los colores de la app.
import { colors } from '../theme';

const modules = new Map<string, Promise<boolean>>();
export function loadModule(src: string): Promise<boolean> {
  const running = modules.get(src);
  if (running) return running;
  const promise = new Promise<boolean>((resolve) => {
    const tag = document.createElement('script');
    tag.type = 'module';
    tag.src = src;
    tag.onload = () => resolve(true);
    tag.onerror = () => { modules.delete(src); tag.remove(); resolve(false); };
    document.head.appendChild(tag);
  });
  modules.set(src, promise);
  return promise;
}

export const familyTheme = (): Record<string, string> => ({
  '--hoard-accent': colors.accent, '--hoard-accent-soft': colors.surface2, '--hoard-accent-line': colors.border,
  '--hoard-text': colors.text, '--hoard-text-dim': colors.textDim, '--hoard-text-muted': colors.textDim,
  '--hoard-border': colors.border, '--hoard-surface': colors.surface, '--hoard-elevated': colors.surface, '--hoard-hover': colors.surface2,
  '--hoard-success': colors.good, '--hoard-warning': colors.warn, '--hoard-danger': colors.danger,
});
