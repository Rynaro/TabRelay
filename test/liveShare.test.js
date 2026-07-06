// test/liveShare.test.js — unit coverage for the SINGLE share-liveness +
// attribution resolver (lib/liveShare.js#resolveLiveShare/attributePromotion),
// plus a consistency matrix proving lib/hud.js's view-model and
// background.js's own action-guard verdict (via lib/remote.js#describeRemoteAction,
// the exact function runRemoteAction calls) can never disagree, for every
// synthetic state this module can produce — the mechanical proof behind the
// "no duplicated criteria anywhere" requirement (see lib/liveShare.js's own
// header for the confirmed root cause this module fixes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLiveShare, attributePromotion } from '../extension/lib/liveShare.js';
import { buildHudModel } from '../extension/lib/hud.js';
import { describeRemoteAction } from '../extension/lib/remote.js';

// ---------------------------------------------------------------------------
// attributePromotion
// ---------------------------------------------------------------------------

test('attributePromotion: direct route — the tab IS a promotion\'s hosted tab', () => {
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  const found = attributePromotion(state, 1);
  assert.deepEqual(found, { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } });
});

test('attributePromotion: attributed route — the tab is the presentSession-linked meeting tab', () => {
  // The REAL production shape this bug report came from: the sharing tab
  // (2, the Meet tab) is never the hosted tab (1) — only presentSession
  // links them.
  const state = {
    promotions: { '500': { hostedTabId: 1, swappedOut: [] } },
    presentSession: { hostedWindowId: 500, meetingTabId: 2, ts: 1 },
  };
  const found = attributePromotion(state, 2);
  assert.deepEqual(found, { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } });
});

test('attributePromotion: presentSession pointing at a promotion that no longer exists resolves to null', () => {
  const state = { promotions: {}, presentSession: { hostedWindowId: 500, meetingTabId: 2, ts: 1 } };
  assert.equal(attributePromotion(state, 2), null);
});

test('attributePromotion: no match at all', () => {
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  assert.equal(attributePromotion(state, 999), null);
});

test('attributePromotion: null-safe on missing promotions/presentSession', () => {
  assert.equal(attributePromotion({}, 1), null);
  assert.equal(attributePromotion(null, 1), null);
});

// ---------------------------------------------------------------------------
// resolveLiveShare — mode: "none"
// ---------------------------------------------------------------------------

test('resolveLiveShare: nothing sharing anywhere -> mode "none"', () => {
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  const tabs = [{ id: 1, url: 'https://a.example.com' }];
  const res = resolveLiveShare(state, tabs);
  assert.deepEqual(res, { mode: 'none', meetingTabId: null, hostedTabId: null, promotion: null, sharingTab: null });
});

test('resolveLiveShare: empty/absent tabsSnapshot never throws', () => {
  assert.equal(resolveLiveShare({}, undefined).mode, 'none');
  assert.equal(resolveLiveShare({}, []).mode, 'none');
});

// ---------------------------------------------------------------------------
// resolveLiveShare — mode: "unmanaged"
// ---------------------------------------------------------------------------

test('resolveLiveShare: some tab is sharing but attributes to no promotion -> mode "unmanaged"', () => {
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  const tabs = [
    { id: 1, url: 'https://a.example.com' }, // the hosted tab — NOT sharing
    { id: 9, url: 'https://unrelated.example.com', sharingState: { screen: 'Screen' } }, // some other, unmanaged share
  ];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'unmanaged');
  assert.equal(res.hostedTabId, null);
  assert.equal(res.promotion, null);
  assert.equal(res.sharingTab.id, 9);
});

test('resolveLiveShare: no promotions at all, something is sharing -> mode "unmanaged"', () => {
  const state = { promotions: {}, presentSession: null };
  const tabs = [{ id: 9, url: 'https://unrelated.example.com', sharingState: { screen: 'Screen' } }];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'unmanaged');
});

// ---------------------------------------------------------------------------
// resolveLiveShare — mode: "managed" — the two routes
// ---------------------------------------------------------------------------

test('resolveLiveShare: direct route — the hosted tab itself carries sharingState.screen', () => {
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  const tabs = [{ id: 1, url: 'https://a.example.com', sharingState: { screen: 'Window' } }];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'managed');
  assert.equal(res.hostedTabId, 1);
  assert.equal(res.meetingTabId, null, 'no meeting tab is known via this route');
  assert.equal(res.sharingTab.id, 1);
  assert.deepEqual(res.promotion, { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } });
});

test('resolveLiveShare: THE LIVE SYMPTOM SCENARIO — the Meet (calling) tab carries sharingState.screen, not the hosted tab', () => {
  // This is the confirmed root cause (see lib/liveShare.js's header): a
  // present-to-meeting share is live, but Firefox tags the tab that CALLED
  // getDisplayMedia() (the Meet tab), never the passively-displayed hosted
  // tab living in its own dedicated window.
  const state = {
    promotions: { '500': { hostedTabId: 1, swappedOut: [] } },
    presentSession: { hostedWindowId: 500, meetingTabId: 2, ts: 1 },
  };
  const tabs = [
    { id: 1, url: 'https://slides.example.com/deck' }, // hosted tab — no sharingState at all
    { id: 2, url: 'https://meet.google.com/xyz', sharingState: { screen: 'Window' } }, // Meet tab — the capturing one
  ];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'managed');
  assert.equal(res.hostedTabId, 1, 'resolves the CONTENT tab, not the Meet tab');
  assert.equal(res.meetingTabId, 2);
  assert.equal(res.sharingTab.id, 2, 'the resolved sharingTab is the one Firefox actually reports (Meet)');
});

test('resolveLiveShare: presentSession names a meeting tab that is not currently sharing -> not attributed via that route', () => {
  const state = {
    promotions: { '500': { hostedTabId: 1, swappedOut: [] } },
    presentSession: { hostedWindowId: 500, meetingTabId: 2, ts: 1 },
  };
  const tabs = [
    { id: 1, url: 'https://slides.example.com/deck' },
    { id: 2, url: 'https://meet.google.com/xyz' }, // not sharing right now
  ];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'none');
});

test('resolveLiveShare: honest boundary — a manually re-picked share with no presentSession link is unmanaged, never guessed', () => {
  // A promotion exists (staged earlier), a meeting tab is now sharing, but
  // nothing ever recorded that THIS meeting tab belongs to THIS promotion
  // (e.g. stage-only, followed by manually sharing from a later-opened
  // meeting without ever re-invoking Fast Share). Documented gap — see
  // lib/liveShare.js's "Honest boundary" note.
  const state = { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null };
  const tabs = [
    { id: 1, url: 'https://slides.example.com/deck' },
    { id: 2, url: 'https://meet.google.com/xyz', sharingState: { screen: 'Window' } },
  ];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'unmanaged');
  assert.equal(res.hostedTabId, null);
});

// ---------------------------------------------------------------------------
// resolveLiveShare — deterministic tie-break (ambiguous, multiple candidates)
// ---------------------------------------------------------------------------

test('resolveLiveShare: ambiguous — two promotions both directly attributable -> the most recently created window wins', () => {
  const state = {
    promotions: {
      '500': { hostedTabId: 1, swappedOut: [] },
      '600': { hostedTabId: 2, swappedOut: [] },
    },
    presentSession: null,
  };
  const tabs = [
    { id: 1, url: 'https://a.example.com', sharingState: { screen: 'Window' } },
    { id: 2, url: 'https://b.example.com', sharingState: { screen: 'Window' } },
  ];
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'managed');
  assert.equal(res.hostedTabId, 2, 'window 600 (higher/most recent id) wins over window 500');
});

test('resolveLiveShare: ambiguous — meeting-tab route with multiple promotions and no presentSession link falls back to the most recent', () => {
  const state = {
    promotions: {
      '500': { hostedTabId: 1, swappedOut: [] },
      '600': { hostedTabId: 2, swappedOut: [] },
    },
    presentSession: null, // no link recorded at all
  };
  const tabs = [{ id: 9, url: 'https://meet.google.com/xyz', sharingState: { screen: 'Window' } }];
  // Neither promotion is directly attributable (hosted tabs 1/2 aren't
  // sharing), and there's no presentSession link — this is the documented
  // "honest boundary" from the test above, just re-confirmed for >1
  // promotion: never guessed.
  const res = resolveLiveShare(state, tabs);
  assert.equal(res.mode, 'unmanaged');
});

// ---------------------------------------------------------------------------
// Consistency matrix: hud.js's view-model state and background.js's action
// guard (lib/remote.js#describeRemoteAction, exactly what runRemoteAction
// calls) must always agree, for every mode resolveLiveShare can produce.
// ---------------------------------------------------------------------------

const MATRIX = [
  {
    label: 'none — nothing sharing anywhere',
    state: { promotions: {}, presentSession: null },
    tabs: [{ id: 1, url: 'https://a.example.com' }],
  },
  {
    label: 'unmanaged — a tab shares, TabRelay never promoted it',
    state: { promotions: {}, presentSession: null },
    tabs: [{ id: 9, url: 'https://unrelated.example.com', sharingState: { screen: 'Screen' } }],
  },
  {
    label: 'managed — direct route (hosted tab itself carries sharingState)',
    state: { promotions: { '500': { hostedTabId: 1, swappedOut: [] } }, presentSession: null },
    tabs: [{ id: 1, url: 'https://a.example.com', sharingState: { screen: 'Window' } }],
  },
  {
    label: 'managed — the live symptom scenario (Meet tab carries sharingState, not the hosted tab)',
    state: {
      promotions: { '500': { hostedTabId: 1, swappedOut: [] } },
      presentSession: { hostedWindowId: 500, meetingTabId: 2, ts: 1 },
    },
    tabs: [
      { id: 1, url: 'https://slides.example.com/deck' },
      { id: 2, url: 'https://meet.google.com/xyz', sharingState: { screen: 'Window' } },
    ],
  },
  {
    label: 'ambiguous, resolved deterministically -> still managed and self-consistent',
    state: {
      promotions: { '500': { hostedTabId: 1, swappedOut: [] }, '600': { hostedTabId: 2, swappedOut: [] } },
      presentSession: null,
    },
    tabs: [
      { id: 1, url: 'https://a.example.com', sharingState: { screen: 'Window' } },
      { id: 2, url: 'https://b.example.com', sharingState: { screen: 'Window' } },
    ],
  },
];

for (const { label, state, tabs } of MATRIX) {
  test(`consistency: hud model and background remote-action guard agree — ${label}`, () => {
    const resolution = resolveLiveShare(state, tabs);

    // Mirrors exactly what popup.js/sidebar.js now do: feed buildHudModel
    // from resolveLiveShare's own output.
    const model = buildHudModel({
      surface: 'sidebar',
      sharingTab: resolution.sharingTab,
      promo: resolution.promotion,
    });

    // Mirrors exactly what background.js#runRemoteAction does.
    const outcome = describeRemoteAction('reload', { hostedTabId: resolution.hostedTabId });

    if (resolution.mode === 'managed') {
      assert.equal(model.state, 'live-cockpit', `${label}: hud must show live-cockpit`);
      assert.equal(outcome.runnable, true, `${label}: the remote-action guard must resolve a hosted tab`);
      assert.equal(outcome.target.tabId, resolution.hostedTabId);
    } else {
      assert.notEqual(model.state, 'live-cockpit', `${label}: hud must NOT claim a managed cockpit`);
      assert.equal(outcome.runnable, false, `${label}: the remote-action guard must honestly refuse`);
      assert.equal(outcome.reason, 'no-hosted-tab');
    }

    if (resolution.mode === 'none') {
      assert.equal(model.live, false);
    } else {
      assert.equal(model.live, true, `${label}: "unmanaged"/"managed" both mean something is genuinely live`);
    }
  });
}
