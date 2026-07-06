// test/picker.test.js — tabrelay-preshare-picker Track P2. Plain-data unit
// tests for extension/lib/picker.js — no browser mocking needed (see the
// module's own header for why).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCandidateList, shouldCaptureThumbnail } from '../extension/lib/picker.js';

test('candidate list returns all eligible tabs by recency', () => {
  // AC-371: the FULL eligible set (auto-pick's tier-2 breadth), ordered
  // lastAccessed descending — not just one tab per window.
  const tabs = [
    { id: 1, windowId: 10, lastAccessed: 100, title: 'A', favIconUrl: 'a.ico' },
    { id: 2, windowId: 11, lastAccessed: 300, title: 'B', favIconUrl: 'b.ico' },
    { id: 3, windowId: 10, lastAccessed: 200, title: 'C', favIconUrl: 'c.ico' },
  ];
  const entries = buildCandidateList(tabs);
  assert.deepEqual(entries.map((e) => e.tabId), [2, 3, 1]);
});

test('meeting-host tabs are excluded from candidates', () => {
  // AC-372
  const tabs = [
    { id: 1, windowId: 10, lastAccessed: 100, title: 'Meet' },
    { id: 2, windowId: 11, lastAccessed: 200, title: 'Content', favIconUrl: 'x.ico' },
  ];
  const entries = buildCandidateList(tabs, { meetingTabIds: [1] });
  assert.deepEqual(entries.map((e) => e.tabId), [2]);
});

test('already-promoted tabs are excluded from candidates', () => {
  // AC-373 — covers the promoted 🎯 window's own tab too, since it always
  // equals some promotion's hostedTabId.
  const tabs = [
    { id: 5, windowId: 20, lastAccessed: 500, title: 'Hosted', favIconUrl: 'h.ico' },
    { id: 6, windowId: 21, lastAccessed: 100, title: 'Other', favIconUrl: 'o.ico' },
  ];
  const entries = buildCandidateList(tabs, { promotedTabIds: [5] });
  assert.deepEqual(entries.map((e) => e.tabId), [6]);
});

test('pinned tabs and own extension pages are excluded', () => {
  // AC-374
  const tabs = [
    { id: 1, windowId: 10, lastAccessed: 300, pinned: true, title: 'Pinned', favIconUrl: 'p.ico' },
    { id: 2, windowId: 10, lastAccessed: 200, url: 'moz-extension://abc123/sidebar/sidebar.html', title: 'TabRelay cockpit' },
    { id: 3, windowId: 11, lastAccessed: 100, title: 'Content', favIconUrl: 'c.ico' },
  ];
  const entries = buildCandidateList(tabs);
  assert.deepEqual(entries.map((e) => e.tabId), [3]);
});

test('readable candidates carry real title and favicon', () => {
  // AC-375
  const tabs = [{ id: 1, windowId: 10, lastAccessed: 100, title: 'My Deck', favIconUrl: 'https://example.com/f.ico' }];
  const [entry] = buildCandidateList(tabs);
  assert.equal(entry.redacted, false);
  assert.equal(entry.title, 'My Deck');
  assert.equal(entry.favIconUrl, 'https://example.com/f.ico');
  assert.equal(entry.label, 'My Deck');
});

test('redacted candidates get an honest generated label', () => {
  // AC-376 — no title/favIconUrl at all (Firefox redacted them); the label
  // is built ONLY from id/windowId/lastAccessed, never an invented title.
  const now = 1_000_000;
  const tabs = [{ id: 7, windowId: 12, lastAccessed: now - 5 * 60 * 1000 }];
  const [entry] = buildCandidateList(tabs, { now, windowOrdinals: { 12: 2 } });
  assert.equal(entry.redacted, true);
  assert.equal(entry.title, null);
  assert.equal(entry.favIconUrl, null);
  assert.equal(entry.label, 'Tab — Window 2 · last used 5m ago');
});

test('candidate list re-sorts when recency changes', () => {
  // AC-391 — the function holds no state; calling it again with updated
  // inputs is the whole "re-sort".
  const tabs = [
    { id: 1, windowId: 10, lastAccessed: 100, title: 'A', favIconUrl: 'a.ico' },
    { id: 2, windowId: 11, lastAccessed: 200, title: 'B', favIconUrl: 'b.ico' },
  ];
  const before = buildCandidateList(tabs);
  assert.deepEqual(before.map((e) => e.tabId), [2, 1]);

  tabs[0].lastAccessed = 500; // A becomes the most recently used
  const after = buildCandidateList(tabs);
  assert.deepEqual(after.map((e) => e.tabId), [1, 2]);
});

test('thumbnail capture obeys the throttle contract', () => {
  // AC-385: true only within the min-interval, per-refresh-count, and
  // cache-TTL limits — all three must hold at once.
  const now = 10_000;

  // No cache entry yet -> captures, as long as the budget allows.
  assert.equal(shouldCaptureThumbnail(1, {}, now, { maxPerRefresh: 2 }), true);

  // Budget already spent this refresh -> refused regardless of cache state.
  assert.equal(shouldCaptureThumbnail(1, {}, now, { maxPerRefresh: 2, capturedThisRefresh: 2 }), false);

  // Fresh cached image (within TTL) -> no recapture needed yet.
  const freshCache = { 1: { ts: now - 5_000 } };
  assert.equal(shouldCaptureThumbnail(1, freshCache, now, { ttlMs: 30_000, minIntervalMs: 10_000 }), false);

  // Stale (past TTL) but still within the per-tab min-interval -> refused.
  const staleButRecentCache = { 1: { ts: now - 20_000 } };
  assert.equal(shouldCaptureThumbnail(1, staleButRecentCache, now, { ttlMs: 15_000, minIntervalMs: 25_000 }), false);

  // Stale AND past the min-interval -> allowed.
  const eligibleCache = { 1: { ts: now - 40_000 } };
  assert.equal(shouldCaptureThumbnail(1, eligibleCache, now, { ttlMs: 15_000, minIntervalMs: 25_000 }), true);

  // A Map-backed cache works identically to a plain object.
  const mapCache = new Map([[1, { ts: now - 40_000 }]]);
  assert.equal(shouldCaptureThumbnail(1, mapCache, now, { ttlMs: 15_000, minIntervalMs: 25_000 }), true);
});
