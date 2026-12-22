// Los cambios que propone un agente solo se deciden en el ordenador: en el móvil nativo no hay nada que enseñar.
export interface Change { id: string; uri: string; op: string; path: string; before: unknown; after: unknown; reason?: string }
export type Piece = { type: 'same' | 'ins' | 'del'; text: string };
export const proposed = (_path: string, _uri?: string): object => ({});
export const placeUri = (_kind: 'item' | 'room' | 'container' | 'task' | 'kit' | 'home', _id: string): string => '';
export const useChanges = (): Change[] => [];
export const pieces = (before: string, after: string): Piece[] => [{ type: 'del', text: before }, { type: 'ins', text: after }];
export function Proposals(_props: { uri: string }): null {
  return null;
}
