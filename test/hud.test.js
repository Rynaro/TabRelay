import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHudModel, hudModelsEqual } from '../extension/lib/hud.js';

test('idle-with-meeting model', () => {
  // AC-231: idle, a meeting tab is open, active tab is a promotable content
  // tab -> the model's primary action is present-to-meeting.
  const model = buildHudModel({
    sharingTab: null,
    isActiveMeetingHost: false,
    meetingTabPresent: true,
  });

  assert.equal(model.state, 'idle-content-with-meeting');
  assert.equal(model.primaryAction?.id, 'present-to-meeting');
});

test('idle-no-meeting model', () => {
  // AC-232: idle, no meeting tab open anywhere -> primary action is
  // stage-only promotion.
  const model = buildHudModel({
    sharingTab: null,
    isActiveMeetingHost: false,
    meetingTabPresent: false,
  });

  assert.equal(model.state, 'idle-no-meeting');
  assert.equal(model.primaryAction?.id, 'stage');
});

test('meeting-tab guidance model', () => {
  // AC-233: the active tab is itself a meeting host tab -> guidance state,
  // no promote action of any kind.
  const model = buildHudModel({
    sharingTab: null,
    isActiveMeetingHost: true,
    meetingTabPresent: true,
  });

  assert.equal(model.state, 'idle-on-meeting');
  assert.equal(model.primaryAction, null);
  assert.deepEqual(model.actions, []);
});

test('live cockpit model', () => {
  // AC-234: a TabRelay-staged share is live -> cockpit state listing stop,
  // swap, go-to-meeting, and restore affordances.
  const model = buildHudModel({
    sharingTab: { id: 1, sharingState: { screen: 'Window' } },
    promo: { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } },
    canStopInMeet: true,
  });

  assert.equal(model.state, 'live-cockpit');
  assert.equal(model.live, true);
  assert.deepEqual(
    model.actions.map((a) => a.id).sort(),
    ['go-to-meeting', 'restore', 'stop', 'swap'],
  );
});

test('live-unmanaged model: a tab is sharing but TabRelay did not promote it', () => {
  const model = buildHudModel({
    sharingTab: { id: 9, sharingState: { screen: 'Screen' } },
    promo: null,
    canStopInMeet: false,
  });

  assert.equal(model.state, 'live-unmanaged');
  assert.deepEqual(model.actions.map((a) => a.id).sort(), ['go-to-meeting']);
});

test('stop failure shows fallback hint', () => {
  // AC-223: the popup Stop-presenting button was clicked on a Meet share,
  // and the injected stop click reports clicked:false -> the model carries
  // the manual-stop fallback hint.
  const model = buildHudModel({
    sharingTab: { id: 1, sharingState: { screen: 'Window' } },
    promo: { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } },
    canStopInMeet: true,
    stopResult: { clicked: false, reason: 'stop-control-not-found' },
  });

  assert.ok(model.stopFallbackHint, 'a fallback hint string is present');
  assert.match(model.stopFallbackHint, /stop presenting|sharing indicator/i);
});

test('a successful stop carries no fallback hint', () => {
  const model = buildHudModel({
    sharingTab: { id: 1, sharingState: { screen: 'Window' } },
    promo: { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } },
    canStopInMeet: true,
    stopResult: { clicked: true },
  });

  assert.equal(model.stopFallbackHint, null);
});

test('lastNotice surfaces only while fresh', () => {
  const now = 1_000_000;
  const fresh = buildHudModel({ meetingTabPresent: false, lastNotice: { reason: 'Pinned tabs are not promoted.', ts: now - 5000 }, now });
  assert.equal(fresh.notice, 'Pinned tabs are not promoted.');

  const stale = buildHudModel({ meetingTabPresent: false, lastNotice: { reason: 'Pinned tabs are not promoted.', ts: now - 60_000 }, now });
  assert.equal(stale.notice, null);
});

// ---------------------------------------------------------------------------
// Regression: live operator bug report — "all Remote Control buttons are
// dead clicks, Stop presenting too". Root cause (among others):
// buildLiveCockpit/buildLiveUnmanaged hardcoded `notice: null` regardless of
// `lastNotice` — so ANY background-recorded failure (a rejected swap/deck
// cycle, a locked remote action, ...) was invisible in the cockpit body for
// the entire time a share is live, which is exactly when these buttons are
// clickable. A guard-condition bail with no visible surface is
// indistinguishable from a dead click.
// ---------------------------------------------------------------------------

test('regression: live-cockpit surfaces a fresh lastNotice (used to be hardcoded null)', () => {
  const now = 1_000_000;
  const model = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    lastNotice: { reason: 'Add another tab to the deck before cycling.', ts: now - 1000 },
    now,
  });
  assert.equal(model.state, 'live-cockpit');
  assert.equal(model.notice, 'Add another tab to the deck before cycling.');
});

test('regression: live-unmanaged also surfaces a fresh lastNotice', () => {
  const now = 1_000_000;
  const model = buildHudModel({
    sharingTab: { id: 9, sharingState: { screen: 'Screen' } },
    promo: null,
    canStopInMeet: false,
    lastNotice: { reason: 'That remote action didn’t go through.', ts: now - 1000 },
    now,
  });
  assert.equal(model.state, 'live-unmanaged');
  assert.equal(model.notice, 'That remote action didn’t go through.');
});

test('regression: a stale lastNotice does not linger in live states either', () => {
  const now = 1_000_000;
  const model = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    lastNotice: { reason: 'Old notice.', ts: now - 60_000 },
    now,
  });
  assert.equal(model.notice, null);
});

// ---------------------------------------------------------------------------
// v3 (tabrelay-cockpit-and-deck): surface argument, deck, remote, confidence
// ---------------------------------------------------------------------------

const LIVE_INPUT = {
  sharingTab: { id: 1, sharingState: { screen: 'Window' } },
  promo: { windowId: '500', entry: { hostedTabId: 1, swappedOut: [] } },
  canStopInMeet: true,
};

test('sidebar live cockpit model', () => {
  // AC-302: the sidebar surface exposes stop, swap, deck-next, deck-prev,
  // and remote controls.
  const model = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 },
    hasEnhancedControl: false,
  });

  assert.equal(model.state, 'live-cockpit');
  assert.deepEqual(
    model.actions.map((a) => a.id).sort(),
    ['deck-next', 'deck-prev', 'go-to-meeting', 'restore', 'stop', 'swap'],
  );
  assert.ok(model.remote, 'remote controls section is present');
  assert.ok(model.remote.base.length > 0);
  assert.ok(model.deck, 'deck section is present');
  assert.equal(model.deck.total, 2);
});

test('popup and sidebar share one model source', () => {
  // AC-305: both surfaces derive from the same buildHudModel output,
  // differing only by the surface argument — the shared core fields must be
  // identical; sidebar-only sections are strictly additive.
  const shared = { ...LIVE_INPUT, deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 } };
  const popupModel = buildHudModel({ ...shared, surface: 'popup' });
  const sidebarModel = buildHudModel({ ...shared, surface: 'sidebar' });

  for (const key of ['state', 'live', 'banner', 'primaryAction', 'notice', 'hint', 'stopFallbackHint']) {
    assert.deepEqual(popupModel[key], sidebarModel[key], `"${key}" must match across surfaces`);
  }

  assert.equal(popupModel.deck, undefined, 'popup has no deck section');
  assert.equal(popupModel.remote, undefined, 'popup has no remote section');
  assert.ok(sidebarModel.deck, 'sidebar has a deck section');
  assert.ok(sidebarModel.remote, 'sidebar has a remote section');

  const popupIds = new Set(popupModel.actions.map((a) => a.id));
  const sidebarIds = new Set(sidebarModel.actions.map((a) => a.id));
  for (const id of popupIds) assert.ok(sidebarIds.has(id), `sidebar actions are a superset (missing ${id})`);
});

test('popup cockpit nudge appears only on the popup surface, after a failed sidebar open', () => {
  // AC-307 (bonus HUD-level check; the mechanical VERIFY lives in
  // test/background.integration.test.js): once background.js has recorded
  // cockpitNudge, the popup surface offers a manual "Open cockpit" retry.
  const popupModel = buildHudModel({ ...LIVE_INPUT, surface: 'popup', cockpitNudge: true });
  assert.ok(popupModel.actions.some((a) => a.id === 'open-cockpit'));

  const sidebarModel = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', cockpitNudge: true });
  assert.ok(!sidebarModel.actions.some((a) => a.id === 'open-cockpit'), 'the sidebar itself being open makes the nudge moot');

  const noNudge = buildHudModel({ ...LIVE_INPUT, surface: 'popup', cockpitNudge: false });
  assert.ok(!noNudge.actions.some((a) => a.id === 'open-cockpit'));
});

test('deck cycle honors PF-3 fallback notice', () => {
  // AC-315: if window capture is known not to follow the active tab, the
  // cockpit surfaces the degradation notice rather than silently cycling.
  const degraded = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 },
    capabilities: { windowCaptureFollowsActiveTab: false },
  });
  assert.ok(degraded.deck.notice, 'a PF-3 degradation notice is present');
  assert.match(degraded.deck.notice, /capture|active tab|re-pick/i);

  const healthy = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 },
    capabilities: { windowCaptureFollowsActiveTab: true },
  });
  assert.equal(healthy.deck.notice, null);
});

test('confidence card shows staged snapshot', () => {
  // AC-324: labelled as staged at share start, never as a live feed.
  const model = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    snapshot: { dataUrl: 'data:image/jpeg;base64,AAAA', title: 'My Deck', favIconUrl: null, ts: 1 },
  });

  assert.equal(model.confidence.kind, 'snapshot');
  assert.equal(model.confidence.dataUrl, 'data:image/jpeg;base64,AAAA');
  assert.match(model.confidence.label, /staged/i);
  assert.doesNotMatch(model.confidence.label, /live/i);
});

test('confidence card falls back to title and favicon', () => {
  // AC-325: captureTab unavailable/no image -> title+favicon, never a fake
  // thumbnail.
  const model = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    snapshot: { dataUrl: null, title: 'My Deck', favIconUrl: 'https://example.com/favicon.ico', ts: 1 },
  });

  assert.equal(model.confidence.kind, 'title-favicon');
  assert.equal(model.confidence.title, 'My Deck');
  assert.equal(model.confidence.favIconUrl, 'https://example.com/favicon.ico');
  assert.equal(model.confidence.dataUrl, undefined);

  const nothingAtAll = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', snapshot: null });
  assert.equal(nothingAtAll.confidence.kind, 'none');
});

test('live thumbnail refreshes on interval under Enhanced Control', () => {
  // AC-326: a fresher liveThumbnail (as supplied by a caller who already
  // checked lib/remote.js#canCaptureLiveThumbnail) takes priority over the
  // static promote-time snapshot, and updates across successive "ticks".
  const snapshot = { dataUrl: 'data:image/jpeg;base64,STALE', title: null, favIconUrl: null, ts: 1 };

  const tick1 = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    snapshot,
    hasEnhancedControl: true,
    liveThumbnail: { dataUrl: 'data:image/jpeg;base64,TICK1', ts: 100 },
  });
  assert.equal(tick1.confidence.kind, 'live');
  assert.equal(tick1.confidence.dataUrl, 'data:image/jpeg;base64,TICK1');

  const tick2 = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    snapshot,
    hasEnhancedControl: true,
    liveThumbnail: { dataUrl: 'data:image/jpeg;base64,TICK2', ts: 200 },
  });
  assert.equal(tick2.confidence.dataUrl, 'data:image/jpeg;base64,TICK2', 'the model reflects the newer tick');

  // Without the grant, a liveThumbnail must never be trusted/shown (AC-327).
  const locked = buildHudModel({
    ...LIVE_INPUT,
    surface: 'sidebar',
    snapshot,
    hasEnhancedControl: false,
    liveThumbnail: { dataUrl: 'data:image/jpeg;base64,TICK1', ts: 100 },
  });
  assert.equal(locked.confidence.kind, 'snapshot', 'falls back to the static snapshot without the grant');
});

test('opt-in controls locked without grant', () => {
  // AC-332: scroll/media/laser are shown as a locked opt-in tier.
  const model = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', hasEnhancedControl: false });
  assert.equal(model.remote.enhanced.locked, true);
  assert.equal(model.remote.enhanced.granted, false);
  assert.ok(model.remote.enhanced.actions.length >= 3, 'scroll/media/laser are all listed, just locked');
});

test('enhanced unlock requests within gesture with copy', () => {
  // AC-333: the model supplies honest explanatory copy and the exact action
  // id background/sidebar wiring uses to call permissions.request from the
  // click handler itself (see sidebar.js — the actual gesture-preserving
  // browser.permissions.request() call is UI wiring, not pure model logic).
  const model = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', hasEnhancedControl: false });
  assert.equal(model.remote.enhanced.unlockAction.id, 'enhanced-unlock');
  assert.ok(model.remote.enhanced.unlockCopy.length > 40, 'a real explanation, not a placeholder');
  assert.match(model.remote.enhanced.unlockCopy, /all sites|origins|access/i);
  assert.match(model.remote.enhanced.unlockCopy, /revoke|turn.*off|any time/i);
});

test('revoke re-locks opt-in tier', () => {
  // AC-335: once revoked, the cockpit re-renders back to the locked state —
  // no different than never having granted it, and no live thumbnail shown.
  const granted = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', hasEnhancedControl: true });
  assert.equal(granted.remote.enhanced.locked, false);

  const revoked = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', hasEnhancedControl: false });
  assert.equal(revoked.remote.enhanced.locked, true);
  assert.equal(revoked.confidence?.kind === 'live', false, 'no live capture kind survives a revoke');
});

// ---------------------------------------------------------------------------
// Regression: live operator bug report — "Enhanced Control unlock never
// appears anywhere". Root cause: `model.remote` (which carries the unlock
// affordance) was only ever attached inside the live-cockpit branch, so it
// was invisible in every idle state and in live-unmanaged. Enhanced Control
// doesn't need a hosted tab to be *unlockable* (only the base actions need
// one), so it must be discoverable on the sidebar regardless of state.
// ---------------------------------------------------------------------------

test('regression: Enhanced Control unlock is discoverable on the sidebar in every idle state', () => {
  const idleStates = [
    { meetingTabPresent: false }, // idle-no-meeting
    { meetingTabPresent: true }, // idle-content-with-meeting
    { isActiveMeetingHost: true, meetingTabPresent: true }, // idle-on-meeting
  ];

  for (const stateInput of idleStates) {
    const model = buildHudModel({ ...stateInput, surface: 'sidebar' });
    assert.ok(model.remote, `remote section present for "${model.state}"`);
    assert.equal(model.remote.enhanced.unlockAction.id, 'enhanced-unlock');
    assert.ok(model.remote.enhanced.unlockCopy.length > 0);
  }
});

test('regression: Enhanced Control unlock is discoverable on the sidebar during an unmanaged live share', () => {
  const model = buildHudModel({
    surface: 'sidebar',
    sharingTab: { id: 9, sharingState: { screen: 'Screen' } },
    promo: null, // live-unmanaged: not a TabRelay promotion
  });
  assert.equal(model.state, 'live-unmanaged');
  assert.ok(model.remote, 'remote section (and its unlock affordance) is present even here');
});

test('regression: the widened remote section never leaks onto the popup surface', () => {
  for (const stateInput of [{ meetingTabPresent: false }, { meetingTabPresent: true }, { isActiveMeetingHost: true }]) {
    const model = buildHudModel({ ...stateInput, surface: 'popup' });
    assert.equal(model.remote, undefined, `popup never gets a remote section for "${model.state}"`);
  }
});

// ---------------------------------------------------------------------------
// Regression: live operator bug report — "the sidebar cockpit renders but
// ALL its buttons are unresponsive". Root cause: sidebar.js rebuilt its
// entire DOM (app.replaceChildren()) on every tabs.onUpdated/onActivated
// event, which fires far more often than TabRelay's own state actually
// changes (any tab's title/favicon/audible flag changing anywhere) — a
// user's mousedown/mouseup could straddle two different DOM node instances
// for the same logical button, and the click event never fires. The fix is
// `hudModelsEqual`, used by sidebar.js to skip the DOM rebuild when nothing
// actually changed; these tests cover the comparator itself.
// ---------------------------------------------------------------------------

test('hudModelsEqual: identical models compare equal, including nested sections', () => {
  const a = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 } });
  const b = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 } });
  assert.notEqual(a, b, 'sanity: distinct object instances');
  assert.equal(hudModelsEqual(a, b), true);
});

test('hudModelsEqual: a real change (e.g. deck hostedIndex) compares unequal', () => {
  const a = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 0 } });
  const b = buildHudModel({ ...LIVE_INPUT, surface: 'sidebar', deck: { entries: [{ tabId: 1 }, { tabId: 2 }], hostedIndex: 1 } });
  assert.equal(hudModelsEqual(a, b), false);
});

test('hudModelsEqual: an irrelevant tab-churn event that does not change the model compares equal', () => {
  // Simulates the exact bug scenario: a tabs.onUpdated fire for some
  // unrelated tab (e.g. a favicon change) recomputes the model from
  // identical inputs — sidebar.js must treat this as a no-op, not a rebuild.
  const before = buildHudModel({ meetingTabPresent: true, surface: 'sidebar' });
  const after = buildHudModel({ meetingTabPresent: true, surface: 'sidebar' });
  assert.equal(hudModelsEqual(before, after), true);
});

test('hudModelsEqual: null/undefined handled without throwing', () => {
  assert.equal(hudModelsEqual(null, null), true);
  assert.equal(hudModelsEqual(null, undefined), false);
  assert.equal(hudModelsEqual(buildHudModel(), null), false);
});

// ---------------------------------------------------------------------------
// tabrelay-preshare-picker — Track P3: the picker view-model section
// (AC-381, 383, 384, 392, 393). `candidates` is the plain-data array
// lib/picker.js#buildCandidateList already produces — hud.js only reduces it
// to stable per-row keys + flags, never image data.
// ---------------------------------------------------------------------------

const PICKER_CANDIDATES = [
  { tabId: 1, label: 'My Deck', redacted: false },
  { tabId: 2, label: 'Tab — Window 1 · last used 3m ago', redacted: true },
];

test('picker marks thumbnails enabled under Enhanced Control', () => {
  // AC-381
  const granted = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: true });
  assert.equal(granted.picker.thumbnailsEnabled, true);

  const locked = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: false });
  assert.equal(locked.picker.thumbnailsEnabled, false);
});

test('picker surfaces the Enhanced Control upsell when redacted', () => {
  // AC-383
  const locked = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: false });
  assert.equal(locked.picker.showUpsell, true);
  assert.match(locked.picker.upsellCopy, /name/i);
  assert.match(locked.picker.upsellCopy, /preview/i);

  const granted = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: true });
  assert.equal(granted.picker.showUpsell, false, 'granted Enhanced Control never shows the upsell');

  const allReadable = [{ tabId: 1, label: 'My Deck', redacted: false }];
  const noneRedacted = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: allReadable, hasEnhancedControl: false });
  assert.equal(noneRedacted.picker.showUpsell, false, 'no upsell when nothing is actually redacted');
});

test('picker upsell reuses the enhanced-unlock action', () => {
  // AC-384: the SAME action id the remote section's own unlock button uses,
  // so the same gesture-bound permissions.request() path runs either way.
  const model = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: false });
  assert.equal(model.picker.unlockAction.id, 'enhanced-unlock');
  assert.equal(model.picker.unlockAction.id, model.remote.enhanced.unlockAction.id);
});

test('picker exposes stable ids, labels, and a single default', () => {
  // AC-392
  const candidates = [
    { tabId: 1, label: 'A', redacted: false },
    { tabId: 2, label: 'B', redacted: false },
    { tabId: 3, label: 'C', redacted: true },
  ];
  const model = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates });

  assert.equal(model.picker.entries.length, 3);
  for (const entry of model.picker.entries) {
    assert.equal(typeof entry.tabId, 'number');
    assert.ok(entry.label.length > 0, 'every entry has an accessible label');
  }

  const defaults = model.picker.entries.filter((e) => e.isDefault);
  assert.equal(defaults.length, 1, 'exactly one entry is flagged as the default target');
  assert.equal(defaults[0].tabId, 1);
  assert.equal(model.picker.defaultTabId, 1);
});

test('value-identical picker models compare equal', () => {
  // AC-393: identical stable keys/flags (no image data anywhere in this
  // shape) must compare equal — an unrelated tab-churn event must not force
  // sidebar.js to rebuild the picker DOM mid-click.
  const a = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: PICKER_CANDIDATES, hasEnhancedControl: false });
  const b = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: [...PICKER_CANDIDATES], hasEnhancedControl: false });
  assert.notEqual(a, b, 'sanity: distinct object instances');
  assert.equal(hudModelsEqual(a, b), true);

  const changed = buildHudModel({
    surface: 'sidebar',
    meetingTabPresent: false,
    candidates: [{ tabId: 1, label: 'A', redacted: false }],
    hasEnhancedControl: false,
  });
  assert.equal(hudModelsEqual(a, changed), false, 'a genuinely different candidate set compares unequal');
});

test('no candidates means no picker section at all', () => {
  const model = buildHudModel({ surface: 'sidebar', meetingTabPresent: false, candidates: [] });
  assert.equal(model.picker, undefined);

  const popupModel = buildHudModel({ surface: 'popup', meetingTabPresent: false, candidates: PICKER_CANDIDATES });
  assert.equal(popupModel.picker, undefined, 'the picker never leaks onto the popup surface');
});
