import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideLaunchAction } from '../extension/lib/launcher.js';

test('decideLaunchAction: not promotable -> direct path with the promotability reason (AC-A2)', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: false, reason: 'Pinned tabs are not promoted.' },
    stagedShape: null,
  });
  assert.equal(decision.action, 'direct');
  assert.equal(decision.reason, 'Pinned tabs are not promoted.');
});

test('decideLaunchAction: promotable + no memory -> promote by default (AC-B2)', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: true, reason: null },
    stagedShape: null,
  });
  assert.equal(decision.action, 'promote');
  assert.equal(decision.reason, null);
});

test('decideLaunchAction: promotable + remembered "tab-promoted-window" -> promote (AC-B1)', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: true, reason: null },
    stagedShape: 'tab-promoted-window',
  });
  assert.equal(decision.action, 'promote');
});

test('decideLaunchAction: promotable but remembered "window" -> jump straight to picker (AC-B1)', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: true, reason: null },
    stagedShape: 'window',
  });
  assert.equal(decision.action, 'direct');
  assert.match(decision.reason, /window/);
});

test('decideLaunchAction: promotable but remembered "screen" -> jump straight to picker (AC-B1)', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: true, reason: null },
    stagedShape: 'screen',
  });
  assert.equal(decision.action, 'direct');
  assert.match(decision.reason, /screen/);
});
