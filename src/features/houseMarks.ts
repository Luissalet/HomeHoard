// Marcas invisibles (solo cuentan en la web): qué cosa de la familia es cada fila y dónde se puede soltar un objeto.
import type { ID } from '../db/types';

/** `drop`: la habitación o el mueble acepta que se suelte un objeto encima para guardarlo ahí. `ownPress`: la pulsación larga ya hace algo suyo. */
export function thing(kind: 'item' | 'room' | 'container' | 'task', id: ID, title: string, drop = false, ownPress = false): object {
  return { dataSet: { hoardThing: `hoard://homehoard/${kind}/${encodeURIComponent(id)}`, hoardTitle: title, ...(drop ? { homeDrop: `${kind}:${id}`, hoardOwnDrop: '' } : {}), ...(ownPress ? { hoardOwnPress: '' } : {}) } };
}
