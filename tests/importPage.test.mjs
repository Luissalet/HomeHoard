import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const page = readFileSync(new URL('../bridge/homehoard_server/pages.py', import.meta.url), 'utf8');
const script = page.match(/<script>([\s\S]+?)<\/script>/)[1];

test('the backup page uses the singular for one item', async () => {
  const elements = { status: {}, message: {}, upload: {} };
  const fetch = async () => ({ json: async () => ({ ready: true, items: 1 }) });
  await runInNewContext(script, {
    document: { getElementById: (id) => elements[id] },
    fetch,
  });
  assert.equal(elements.status.textContent, '1 objeto · último cambio sin fecha');
});
