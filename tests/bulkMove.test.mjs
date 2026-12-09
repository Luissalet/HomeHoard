import assert from 'node:assert/strict';
import test from 'node:test';
import { moveSelectedItems } from '../src/db/bulkMove.ts';

test('a bulk move leaves failed items available for retry and changes only the destination fields', async () => {
  const writes = [];
  const data = {
    getItem: async (id) => id === 'missing' ? null : { id },
    updateItem: async (id, patch) => {
      if (id === 'busy') throw new Error('Temporary error');
      writes.push({ id, patch });
    },
  };
  const result = await moveSelectedItems(data, ['lamp', 'missing', 'lamp', 'busy', 'cable'], 'room', null);
  assert.deepEqual(result, { moved: ['lamp', 'cable'], failed: ['missing', 'busy'] });
  assert.deepEqual(writes, ['lamp', 'cable'].map((id) => ({ id, patch: { room_id: 'room', container_id: null } })));
});
