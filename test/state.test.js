import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, mergeState } from '../extension/lib/state.js';

test('defaultState: fresh install shape (spec §5)', () => {
  assert.deepEqual(defaultState(), { origins: {}, promotions: {} });
});

test('mergeState: fills defaults for missing base', () => {
  const merged = mergeState(undefined, { origins: { 'a.com': { shape: 'window', lastUsed: 1 } } });
  assert.deepEqual(merged, { origins: { 'a.com': { shape: 'window', lastUsed: 1 } }, promotions: {} });
});

test('mergeState: does not mutate the base object', () => {
  const base = { origins: {}, promotions: { '1': { tabId: 1 } } };
  const merged = mergeState(base, { origins: { 'a.com': { shape: 'screen', lastUsed: 2 } } });
  assert.deepEqual(base.origins, {}, 'base untouched');
  assert.deepEqual(merged.promotions, { '1': { tabId: 1 } }, 'unrelated key preserved');
});
