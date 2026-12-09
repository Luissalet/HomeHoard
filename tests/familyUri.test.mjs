import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { containsFamilyRef, familyLanguage, familyText, FAMILY_OPEN_PATH, FAMILY_RELATED_PATH, isFamilyRef, isWebManual, itemUri } from '../src/features/familyUri.ts';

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
  assert.match(native, /export function FamilyRelated\(_props: \{ itemId: ID; onCount\?: [^}]+\}\) \{\s+return null;/);
});
test('links can be present in read-only prose with a locator', () => {
  assert.ok(containsFamilyRef('See hoard://sample/document/guide#page:3.'));
  assert.ok(!containsFamilyRef('See https://example.invalid/guide.'));
  assert.ok(isWebManual('https://example.invalid/manual'));
  assert.ok(!isWebManual('file:///example/manual'));
  assert.ok(!isWebManual('https://user@example.invalid/manual'));
});

test('family copy follows the document language', () => {
  assert.equal(familyText[familyLanguage('es-ES')].arrived, 'Abierto desde la familia: ');
  assert.equal(familyText[familyLanguage('en-GB')].arrived, 'Opened from the family: ');
  assert.equal(familyLanguage(undefined), 'es');
});
