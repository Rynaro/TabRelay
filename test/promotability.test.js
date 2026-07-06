import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPromotability } from '../extension/lib/promotability.js';

test('assessPromotability: a normal http(s) tab is promotable (AC-A1)', () => {
  const result = assessPromotability({ url: 'https://meet.google.com/abc', pinned: false });
  assert.equal(result.promotable, true);
  assert.equal(result.reason, null);
});

test('assessPromotability: rejects the tab that is itself currently screen-sharing (AC-A2)', () => {
  const result = assessPromotability({
    url: 'https://meet.google.com/abc',
    sharingState: { screen: 'Window' },
  });
  assert.equal(result.promotable, false);
  assert.match(result.reason, /already the tab/i);
});

test('assessPromotability: rejects pinned tabs (AC-A2)', () => {
  const result = assessPromotability({ url: 'https://example.com', pinned: true });
  assert.equal(result.promotable, false);
  assert.match(result.reason, /pinned/i);
});

test('assessPromotability: rejects about: pages (AC-A2)', () => {
  const result = assessPromotability({ url: 'about:preferences' });
  assert.equal(result.promotable, false);
  assert.match(result.reason, /privileged/i);
});

test('assessPromotability: rejects moz-extension: pages', () => {
  const result = assessPromotability({ url: 'moz-extension://id/options/options.html' });
  assert.equal(result.promotable, false);
  assert.match(result.reason, /privileged/i);
});

test('assessPromotability: rejects a tab with no url', () => {
  const result = assessPromotability({});
  assert.equal(result.promotable, false);
});

test('assessPromotability: camera/microphone-only does NOT block promotion (only screen capture does)', () => {
  // Regression guard for the cam/mic→LIVE conflation fix: being on camera/mic
  // in a meeting must not make Fast Share treat the tab as "already sharing".
  const result = assessPromotability({
    url: 'https://example.com',
    sharingState: { camera: true, microphone: true },
  });
  assert.equal(result.promotable, true);
  assert.equal(result.reason, null);
});
