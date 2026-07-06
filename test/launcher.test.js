import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideLaunchAction, pickSidebarPresentTarget } from '../extension/lib/launcher.js';
import { buildCandidateList } from '../extension/lib/picker.js';

const promotable = { promotable: true, reason: null };

test('decideLaunchAction: not promotable -> direct path with the promotability reason', () => {
  const decision = decideLaunchAction({
    promotability: { promotable: false, reason: 'Pinned tabs are not promoted.' },
  });
  assert.equal(decision.action, 'direct');
  assert.equal(decision.reason, 'Pinned tabs are not promoted.');
});

test('meeting tab yields guidance, not promotion', () => {
  // AC-203: the active tab is itself a recognised meeting host tab -> the
  // launcher returns a guidance action without creating any window.
  const decision = decideLaunchAction({
    promotability: promotable,
    isMeetingHost: true,
  });
  assert.equal(decision.action, 'guidance');
  assert.match(decision.reason, /present/i);
});

test('meeting-host guidance wins over a live share and over an already-promoted tab', () => {
  const decision = decideLaunchAction({
    promotability: promotable,
    isMeetingHost: true,
    alreadyPromoted: true,
    livePromotedShare: true,
    meetingTabPresent: true,
  });
  assert.equal(decision.action, 'guidance');
});

test('re-invoke on promoted tab never re-promotes', () => {
  // AC-204: the active tab is already the hosted tab of a live promotion ->
  // the launcher returns an already-promoted focus action instead of
  // creating a second window.
  const decision = decideLaunchAction({
    promotability: promotable,
    alreadyPromoted: true,
  });
  assert.equal(decision.action, 'focus-existing');
});

test('live share routes fast-share to swap', () => {
  // AC-210: a TabRelay-promoted window is actively screen-sharing and a
  // DIFFERENT promotable tab is active -> routes to swap instead of promote.
  const decision = decideLaunchAction({
    promotability: promotable,
    alreadyPromoted: false,
    livePromotedShare: true,
  });
  assert.equal(decision.action, 'swap');
});

test('live share + meeting tab present still swaps, never promotes a second window', () => {
  const decision = decideLaunchAction({
    promotability: promotable,
    livePromotedShare: true,
    meetingTabPresent: true,
  });
  assert.equal(decision.action, 'swap');
});

test('a meeting tab open and no live share -> present-to-meeting (AC-201)', () => {
  const decision = decideLaunchAction({
    promotability: promotable,
    meetingTabPresent: true,
  });
  assert.equal(decision.action, 'present');
});

test('no meeting tab open anywhere and no live share -> stage-only (AC-205/206)', () => {
  const decision = decideLaunchAction({
    promotability: promotable,
    meetingTabPresent: false,
  });
  assert.equal(decision.action, 'stage-only');
});

test('decideLaunchAction: defaults are safe when only promotability is given', () => {
  const decision = decideLaunchAction({ promotability: promotable });
  assert.equal(decision.action, 'stage-only');
});

// ---------------------------------------------------------------------------
// Regression: live operator bug reports (two rounds).
//
// Round 1 — "Present this tab to your meeting" did nothing when clicked in
// the sidebar cockpit (H1, confirmed). The cockpit always lives in the
// meeting window (AC-306), so "the active tab of the invoking window" (the
// toolbar/keyboard path's own signal) is always the meeting tab itself —
// decideLaunchAction above correctly refuses to promote it (isMeetingHost ->
// guidance). A sidebar-initiated present therefore needs its OWN target.
//
// Round 2 — the first fix's picker excluded the ENTIRE invoking (meeting)
// WINDOW, which broke the common single-window setup (Meet tab + content
// tabs sharing one window) entirely: with no other window to look at, the
// picker always returned null. Corrected to a TAB-level (not window-level)
// exclusion, in two tiers — see lib/launcher.js#pickSidebarPresentTarget's
// header for the full rationale. These are the pure semantics of that pick;
// this test block supersedes the original (round 1) test set below.
// ---------------------------------------------------------------------------

test('pickSidebarPresentTarget: tier 1 — the active tab of another window wins by recency', () => {
  const meetingTab = { id: 1, windowId: 10, active: true, lastAccessed: 999999 };
  const stale = { id: 2, windowId: 11, active: true, lastAccessed: 100 };
  const recent = { id: 3, windowId: 12, active: true, lastAccessed: 9999 };
  const target = pickSidebarPresentTarget([meetingTab, stale, recent], { meetingTabIds: [1] });
  assert.equal(target, recent, 'most-recently-active eligible tab wins, not just any other window');
});

test('pickSidebarPresentTarget: tier 1 includes the invoking window\'s OWN active tab when it is not the meeting tab', () => {
  // Bug-fix-3's core scenario: one window holds both the Meet tab and a
  // content tab; the content tab is active. A sidebar click never changes
  // tab activation, so this content tab IS what "this tab" means.
  const meetingTab = { id: 1, windowId: 10, active: false, lastAccessed: 1 };
  const contentTabSameWindow = { id: 2, windowId: 10, active: true, lastAccessed: 500 };
  const target = pickSidebarPresentTarget([meetingTab, contentTabSameWindow], { meetingTabIds: [1] });
  assert.equal(target, contentTabSameWindow);
});

test('pickSidebarPresentTarget: tier 2 — single window, sitting ON the Meet tab, widens to any tab', () => {
  // The other bug-fix-3 scenario: one window, Meet tab currently focused (so
  // tier 1's only candidate is excluded as a meeting-host tab) — must widen
  // to background (non-active) tabs rather than returning the honest null.
  const meetingTab = { id: 1, windowId: 10, active: true, lastAccessed: 9999 };
  const backgroundTab = { id: 2, windowId: 10, active: false, lastAccessed: 500 };
  const olderBackgroundTab = { id: 3, windowId: 10, active: false, lastAccessed: 100 };
  const target = pickSidebarPresentTarget([meetingTab, backgroundTab, olderBackgroundTab], { meetingTabIds: [1] });
  assert.equal(target, backgroundTab, 'the most recently used background tab, not the older one');
});

test('pickSidebarPresentTarget: excludes known meeting-host tab ids regardless of window', () => {
  const meetingTabElsewhere = { id: 5, windowId: 20, active: true, lastAccessed: 999999 };
  const contentTab = { id: 6, windowId: 21, active: true, lastAccessed: 100 };
  const target = pickSidebarPresentTarget([meetingTabElsewhere, contentTab], { meetingTabIds: [5] });
  assert.equal(target, contentTab);
});

test('pickSidebarPresentTarget: excludes tabs already hosted by an existing promotion (covers the promoted 🎯 window\'s own tab)', () => {
  const alreadyHosted = { id: 30, windowId: 40, active: true, lastAccessed: 999999 };
  const eligible = { id: 31, windowId: 41, active: true, lastAccessed: 100 };
  const target = pickSidebarPresentTarget([alreadyHosted, eligible], { promotedTabIds: [30] });
  assert.equal(target, eligible);
});

test('pickSidebarPresentTarget: excludes pinned tabs in both tiers', () => {
  const pinnedActive = { id: 7, windowId: 30, active: true, pinned: true, lastAccessed: 999999 };
  const normalActive = { id: 8, windowId: 31, active: true, pinned: false, lastAccessed: 100 };
  assert.equal(pickSidebarPresentTarget([pinnedActive, normalActive]), normalActive);

  // Tier 2: a single window, only a pinned background tab besides the
  // (excluded) meeting tab — still honestly nothing eligible.
  const meetingTab = { id: 1, windowId: 10, active: true, lastAccessed: 1 };
  const pinnedBackground = { id: 2, windowId: 10, active: false, pinned: true, lastAccessed: 500 };
  assert.equal(pickSidebarPresentTarget([meetingTab, pinnedBackground], { meetingTabIds: [1] }), null);
});

test('pickSidebarPresentTarget: honest null when nothing is eligible in either tier (never a silent no-op upstream)', () => {
  assert.equal(pickSidebarPresentTarget([]), null);
  assert.equal(pickSidebarPresentTarget(null), null);
  assert.equal(pickSidebarPresentTarget(undefined), null);

  // Only the meeting tab exists anywhere — the genuinely-empty case.
  const onlyTheMeetingTab = { id: 1, windowId: 10, active: true, lastAccessed: 1 };
  assert.equal(pickSidebarPresentTarget([onlyTheMeetingTab], { meetingTabIds: [1] }), null);

  const onlyPinned = { id: 2, windowId: 11, active: true, pinned: true, lastAccessed: 1 };
  assert.equal(pickSidebarPresentTarget([onlyPinned]), null);
});

test('pickSidebarPresentTarget: missing lastAccessed defaults to 0, never throws', () => {
  const noTimestamp = { id: 1, windowId: 10, active: true };
  const withTimestamp = { id: 2, windowId: 11, active: true, lastAccessed: 10 };
  assert.equal(pickSidebarPresentTarget([noTimestamp, withTimestamp]), withTimestamp);
});

// ---------------------------------------------------------------------------
// tabrelay-preshare-picker (AC-377): pickSidebarPresentTarget and
// buildCandidateList (lib/picker.js) now consume the SAME extracted
// eligibility predicate (isEligibleCandidate) + recency comparator
// (byRecencyDesc) — this is a deliberate behavior change to
// pickSidebarPresentTarget, which never excluded own-extension pages
// before. Every fixture above has no `url` field at all, so none of them is
// affected by the new guard; this fixture pins the change itself.
// ---------------------------------------------------------------------------

test('auto-pick and candidate list share one eligibility rule including own-extension-page exclusion', () => {
  const ownPage = { id: 40, windowId: 50, active: true, url: 'moz-extension://abc123/sidebar/sidebar.html', lastAccessed: 999999 };
  const content = { id: 41, windowId: 51, active: true, url: 'https://slides.example.com', lastAccessed: 100 };

  const target = pickSidebarPresentTarget([ownPage, content]);
  assert.equal(target, content, 'pickSidebarPresentTarget never auto-picks its own extension page');

  const candidates = buildCandidateList([ownPage, content]);
  assert.deepEqual(candidates.map((e) => e.tabId), [content.id], 'buildCandidateList excludes the same own-extension-page tab');
});
