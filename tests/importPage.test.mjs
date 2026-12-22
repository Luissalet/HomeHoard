import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const page = readFileSync(new URL('../bridge/homehoard_server/pages.py', import.meta.url), 'utf8');
// The module gets its language and its calls from the label pages; here they are handed to it.
const script = page.match(/<script type="module">([\s\S]+?)<\/script>/)[1].replace(/^import .+$/gm, '');

async function status(lang, answer) {
  const elements = new Map();
  const element = (key) => elements.get(key) ?? elements.set(key, { setAttribute() {} }).get(key);
  await runInNewContext(script, { lang, api: async () => answer, document: { documentElement: {}, getElementById: element, querySelector: element } });
  await new Promise((resolve) => setImmediate(resolve));
  return element('status').textContent;
}

test('the backup page says how many items the computer has, in both languages', async () => {
  assert.equal(await status('es', { ready: true, items: 1 }), 'En este ordenador hay 1 objeto.');
  assert.equal(await status('es', { ready: true, items: 23 }), 'En este ordenador hay 23 objetos.');
  assert.equal(await status('en', { ready: true, items: 1 }), 'There is 1 item on this computer.');
  assert.equal(await status('en', { ready: false, items: 0 }), 'There are no items on this computer yet.');
});
