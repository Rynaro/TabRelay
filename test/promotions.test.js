import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addPromotion,
  removePromotion,
  getPromotion,
  findPromotionByTabId,
  findLivePromotion,
  withSwap,
  allRestoreTargets,
  reconcileOrphans,
} from '../extension/lib/promotions.js';

const entry = { hostedTabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet', swappedOut: [] };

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
  const before = { '1': entry, '2': { ...entry, hostedTabId: 8 } };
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

test('findPromotionByTabId: locates the promotion whose hostedTabId matches', () => {
  const promotions = { '1': entry, '2': { ...entry, hostedTabId: 99 } };
  const found = findPromotionByTabId(promotions, 99);
  assert.equal(found.windowId, '2');
  assert.equal(found.entry.hostedTabId, 99);
});

test('findPromotionByTabId: null when no match', () => {
  assert.equal(findPromotionByTabId({ '1': entry }, 12345), null);
  assert.equal(findPromotionByTabId(null, 1), null);
});

test('findLivePromotion: matches the promotion whose hostedTabId is in the sharing set (AC-210)', () => {
  const promotions = { '1': entry, '2': { ...entry, hostedTabId: 99 } };
  const found = findLivePromotion(promotions, new Set([99]));
  assert.equal(found.windowId, '2');
});

test('findLivePromotion: null when nothing hosted is actually sharing', () => {
  const promotions = { '1': entry };
  assert.equal(findLivePromotion(promotions, new Set([123])), null);
  assert.equal(findLivePromotion(promotions, []), null);
  assert.equal(findLivePromotion({}, [7]), null);
});

test('withSwap: the incoming tab becomes hosted, the old hosted tab is appended to swappedOut', () => {
  const incoming = { tabId: 55, originWindowId: 9, originIndex: 2, originalTitle: 'Slides' };
  const next = withSwap(entry, incoming);

  assert.equal(next.hostedTabId, 55);
  assert.equal(next.originWindowId, 9);
  assert.equal(next.originIndex, 2);
  assert.equal(next.originalTitle, 'Slides');
  assert.deepEqual(next.swappedOut, [
    { tabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet' },
  ]);
  assert.deepEqual(entry.swappedOut, [], 'input entry untouched');
});

test('withSwap: a second swap appends to the existing swappedOut history (multi-swap)', () => {
  const first = withSwap(entry, { tabId: 55, originWindowId: 9, originIndex: 2, originalTitle: 'Slides' });
  const second = withSwap(first, { tabId: 100, originWindowId: 20, originIndex: 0, originalTitle: 'Docs' });

  assert.equal(second.hostedTabId, 100);
  assert.deepEqual(second.swappedOut, [
    { tabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet' },
    { tabId: 55, originWindowId: 9, originIndex: 2, originalTitle: 'Slides' },
  ]);
});

test('allRestoreTargets: the hosted tab plus every swapped-out tab (AC-221 multi-restore)', () => {
  const swapped = withSwap(entry, { tabId: 55, originWindowId: 9, originIndex: 2, originalTitle: 'Slides' });
  const targets = allRestoreTargets(swapped);

  assert.deepEqual(targets, [
    { tabId: 55, originWindowId: 9, originIndex: 2, originalTitle: 'Slides' },
    { tabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet' },
  ]);
});

test('allRestoreTargets: just the hosted tab when nothing has ever been swapped', () => {
  assert.deepEqual(allRestoreTargets(entry), [
    { tabId: 7, originWindowId: 1, originIndex: 3, originalTitle: 'Meet' },
  ]);
});

test('allRestoreTargets: empty array for a null entry', () => {
  assert.deepEqual(allRestoreTargets(null), []);
});

test('reconcileOrphans: keeps promotions whose window still exists (AC-C3 no orphan)', () => {
  const promotions = { '1': entry, '2': { ...entry, hostedTabId: 8 }, '3': { ...entry, hostedTabId: 9 } };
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
