import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePurchaseMinor } from '../src/features/purchaseAmounts.ts';

test('purchase amounts use the currency fraction and accept a decimal comma or point', () => {
  assert.equal(parsePurchaseMinor('12,30', 'EUR'), 1230);
  assert.equal(parsePurchaseMinor('.50', 'GBP'), 50);
  assert.equal(parsePurchaseMinor('15', 'JPY'), 15);
  assert.equal(parsePurchaseMinor('2.015', 'KWD'), 2015);
  assert.equal(parsePurchaseMinor('15,1', 'JPY'), null);
  assert.equal(parsePurchaseMinor('1.001', 'EUR'), null);
  assert.equal(parsePurchaseMinor('', 'EUR'), null);
});
