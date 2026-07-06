import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, mergeState } from '../extension/lib/state.js';

const V3_DEFAULT = {
  promotions: {},
  presentSession: null,
  lastNotice: null,
  settings: { autoReturnToMeeting: true },
  capabilities: { swapIntoPopupWindow: true, windowCaptureFollowsActiveTab: true },
  cockpitNudge: false,
  deck: null,
  snapshot: null,
  enhancedControl: false,
};

test('defaultState: fresh install shape (v3 cockpit-and-deck additions, AC-241/242 origins still gone)', () => {
  assert.deepEqual(defaultState(), V3_DEFAULT);
});

test('defaultState: never mentions the retired origins key', () => {
  assert.equal('origins' in defaultState(), false);
});

test('mergeState: fills defaults for missing base', () => {
  const merged = mergeState(undefined, { lastNotice: { reason: 'x', ts: 1 } });
  assert.deepEqual(merged, { ...V3_DEFAULT, lastNotice: { reason: 'x', ts: 1 } });
});

test('mergeState: does not mutate the base object', () => {
  const base = { promotions: { '1': { hostedTabId: 1 } } };
  const merged = mergeState(base, { lastNotice: { reason: 'y', ts: 2 } });
  assert.deepEqual(base.promotions, { '1': { hostedTabId: 1 } }, 'base untouched');
  assert.deepEqual(merged.promotions, { '1': { hostedTabId: 1 } }, 'unrelated key preserved');
});
