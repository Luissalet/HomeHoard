import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FAMILY_OPEN_PATH, FAMILY_RELATED_PATH, isFamilyRef, itemUri } from '../src/features/familyUri.ts';

test('an object has one family address, whatever its id looks like', () => {
  assert.equal(itemUri('torch'), 'hoard://homehoard/item/torch');
  assert.equal(itemUri('a b/c'), 'hoard://homehoard/item/a%20b%2Fc');
  assert.equal(FAMILY_RELATED_PATH, '/api/family/related');
  assert.equal(FAMILY_OPEN_PATH, '/api/family/open');
});

test('only family references become family links', () => {
  for (const ok of ['hoard://ledger/tx/77', ' hoard://kafka/document/d_1 ', 'hoard://hub/purchase/12']) assert.equal(isFamilyRef(ok), true, ok);
  for (const bad of ['https://example.com/x', 'hoard://ledger', 'hoard://ledger/tx', 'texto con hoard://ledger/tx/77 dentro', '', null, undefined]) assert.equal(isFamilyRef(bad), false, String(bad));
});

test('the page sends the address of the object and nothing about it', () => {
  const web = fs.readFileSync(new URL('../src/features/FamilyRelated.web.tsx', import.meta.url), 'utf8');
  const element = web.slice(web.indexOf("createElement('hoard-related'"), web.indexOf('}', web.indexOf("createElement('hoard-related'")));
  assert.match(element, /uri: itemUri\(itemId\)/);
  assert.doesNotMatch(element, /item-title|title|text-from|scope/);
  const native = fs.readFileSync(new URL('../src/features/FamilyRelated.tsx', import.meta.url), 'utf8');
  assert.match(native, /export function FamilyRelated\(_props: \{ itemId: ID \}\) \{\s+return null;/);
});