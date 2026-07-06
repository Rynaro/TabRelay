import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isBaseAction,
  isEnhancedAction,
  nextZoomFactor,
  describeRemoteAction,
  canCaptureLiveThumbnail,
} from '../extension/lib/remote.js';

test('base controls need no host permission', () => {
  // AC-331: reload/back/forward/zoom act on the hosted tab with no optional
  // permission required, regardless of hasEnhancedControl.
  for (const actionId of ['reload', 'back', 'forward', 'zoom-in', 'zoom-out']) {
    assert.equal(isBaseAction(actionId), true, actionId);
    const outcome = describeRemoteAction(actionId, { hostedTabId: 7, hasEnhancedControl: false });
    assert.equal(outcome.runnable, true, actionId);
    assert.equal(outcome.tier, 'base');
    assert.deepEqual(outcome.target, { tabId: 7 });
  }
});

test('base controls are not runnable without a hosted tab', () => {
  const outcome = describeRemoteAction('reload', { hostedTabId: null });
  assert.equal(outcome.runnable, false);
  assert.equal(outcome.reason, 'no-hosted-tab');
});

test('enhanced actions are locked without the grant', () => {
  for (const actionId of ['scroll', 'media-toggle', 'laser']) {
    assert.equal(isEnhancedAction(actionId), true, actionId);
    const outcome = describeRemoteAction(actionId, { hostedTabId: 7, hasEnhancedControl: false });
    assert.equal(outcome.runnable, false, actionId);
    assert.equal(outcome.reason, 'locked');
  }
});

test('opt-in actions scoped to the hosted tab', () => {
  // AC-334: once granted, an enhanced action only ever targets the hosted
  // tab — describeRemoteAction's shape has no parameter for "some other
  // tab", so there is no way to point it elsewhere.
  const outcome = describeRemoteAction('scroll', { hostedTabId: 42, hasEnhancedControl: true });
  assert.equal(outcome.runnable, true);
  assert.equal(outcome.tier, 'enhanced');
  assert.deepEqual(outcome.target, { tabId: 42 });
});

test('an unknown action id is never runnable', () => {
  const outcome = describeRemoteAction('teleport', { hostedTabId: 1, hasEnhancedControl: true });
  assert.equal(outcome.runnable, false);
  assert.equal(outcome.reason, 'unknown-action');
});

test('nextZoomFactor: steps to Firefox-standard zoom levels', () => {
  assert.equal(nextZoomFactor(1, 'in'), 1.1);
  assert.equal(nextZoomFactor(1, 'out'), 0.9);
});

test('nextZoomFactor: clamps at the ends', () => {
  assert.equal(nextZoomFactor(3, 'in'), 3);
  assert.equal(nextZoomFactor(0.3, 'out'), 0.3);
});

test('nextZoomFactor: an odd current value snaps to the nearest known level first', () => {
  assert.equal(nextZoomFactor(0.83, 'in'), 0.9, 'nearest to 0.83 is 0.8, then steps in to 0.9');
  assert.equal(nextZoomFactor(1.07, 'out'), 1, 'nearest to 1.07 is 1.1, then steps out to 1');
});

test('canCaptureLiveThumbnail: false without the Enhanced Control grant (AC-327 consolidation)', () => {
  assert.equal(canCaptureLiveThumbnail({ hasEnhancedControl: false }), false);
  assert.equal(canCaptureLiveThumbnail(), false);
});

test('canCaptureLiveThumbnail: true once granted', () => {
  assert.equal(canCaptureLiveThumbnail({ hasEnhancedControl: true }), true);
});
