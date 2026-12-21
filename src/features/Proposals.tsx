// Los cambios que propone un agente solo se deciden en el ordenador: en el móvil nativo no hay nada que enseñar.
export const proposed = (_path: string, _uri?: string): object => ({});
export const placeUri = (_kind: 'item' | 'room' | 'container' | 'task' | 'kit', _id: string): string => '';
export function Proposals(_props: { uri: string }): null {
  return null;
}
