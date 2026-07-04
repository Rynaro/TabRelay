import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPromotion,
  removePromotion,
  getPromotion,
  findPromotionByTabId,
  reconcileOrphans,
} from '../extension/lib/promotions.js';

const entry = { tabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet' };

test('addPromotion: adds an entry keyed by string(windowId), does not mutate input', () => {
  const before = {};
  const after = addPromotion(before, 42, entry);
  assert.deepEqual(before, {}, 'input untouched');
  assert.deepEqual(after['42'], entry);
});

test('addPromotion: accepts a numeric or string windowId identically', () => {
  const a = addPromotion({}, 42, entry);
  const b = addPromotion({}, '42', entry);
  assert.deepEqual(a, b);
});

test('removePromotion: drops the entry, leaves others, does not mutate input', () => {
  const before = { '1': entry, '2': { ...entry, tabId: 8 } };
  const after = removePromotion(before, 1);
  assert.equal('1' in before, true, 'input untouched');
  assert.equal('1' in after, false);
  assert.equal('2' in after, true);
});

test('getPromotion: returns the entry or null', () => {
  const promotions = { '42': entry };
  assert.deepEqual(getPromotion(promotions, 42), entry);
  assert.deepEqual(getPromotion(promotions, '42'), entry);
  assert.equal(getPromotion(promotions, 99), null);
  assert.equal(getPromotion(null, 99), null);
});

test('findPromotionByTabId: locates the promotion whose entry.tabId matches', () => {
  const promotions = { '1': entry, '2': { ...entry, tabId: 99 } };
  const found = findPromotionByTabId(promotions, 99);
  assert.equal(found.windowId, '2');
  assert.equal(found.entry.tabId, 99);
});

test('findPromotionByTabId: null when no match', () => {
  assert.equal(findPromotionByTabId({ '1': entry }, 12345), null);
  assert.equal(findPromotionByTabId(null, 1), null);
});

test('reconcileOrphans: keeps promotions whose window still exists (AC-C3 no orphan)', () => {
  const promotions = { '1': entry, '2': { ...entry, tabId: 8 }, '3': { ...entry, tabId: 9 } };
  const { kept, orphaned } = reconcileOrphans(promotions, [1, 3]);

  assert.deepEqual(Object.keys(kept).sort(), ['1', '3']);
  assert.equal(orphaned.length, 1);
  assert.equal(orphaned[0].windowId, '2');
});

test('reconcileOrphans: empty promotions map -> nothing kept, nothing orphaned', () => {
  const { kept, orphaned } = reconcileOrphans({}, [1, 2, 3]);
  assert.deepEqual(kept, {});
  assert.deepEqual(orphaned, []);
});

test('reconcileOrphans: no live windows -> everything orphaned', () => {
  const promotions = { '1': entry };
  const { kept, orphaned } = reconcileOrphans(promotions, []);
  assert.deepEqual(kept, {});
  assert.equal(orphaned.length, 1);
});
