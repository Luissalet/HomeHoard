// Los gestos de la familia solo existen en la web (houseGestures.web.ts).
import type { ID } from '../db/types';

export const thing = (_kind: 'item' | 'room' | 'container' | 'task' | 'kit' | 'loan', _id: ID, _title: string, more?: object): object => more ?? {};
export const dropOn = (_kind: 'room' | 'container', _id: ID): object => ({});
export function useHouseGestures(): void {}
