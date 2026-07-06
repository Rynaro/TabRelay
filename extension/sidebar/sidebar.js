// sidebar.js — TabRelay's persistent live cockpit (S1 v3, AC-301..307).
//
// A thin renderer, same discipline as popup.js: all state-classification
// logic lives in the pure `lib/hud.js#buildHudModel` (called here with
// `surface: "sidebar"`, AC-305) — this file only gathers plain data, builds
// the model, and turns it into DOM + browser.* calls. Persists across tab
// switches / blur for the whole call (that's the point of a sidebar over a
// popup) by reacting to `storage.onChanged` and a couple of tab events
// rather than rendering once and going stale.
//
// BUG FIX (live operator report): a persistent surface that reacts to tab
// events is exposed to a real hazard a transient popup never sees.
// `tabs.onUpdated` fires for ANY property change on ANY tab — favicon,
// audible/mutedInfo, title, discarded, pinned, etc. — which happens
// continuously in a real browsing session and has nothing to do with
// TabRelay's own state. Rebuilding the whole DOM tree
// (`renderModel`'s `app.replaceChildren()`) on every one of those was the
// root cause of "the cockpit renders but every button is unresponsive": a
// user's mousedown and mouseup could land on two different DOM node
// instances for what looks like the same button (torn down and recreated
// between the two events), and the click event then never fires on either.
// Two independent mitigations, both needed:
//  1. `hudModelsEqual` (lib/hud.js) — skip the DOM rebuild entirely when the
//     freshly computed model is identical to what's already rendered. This
//     is what actually GUARANTEES correctness, independent of how often
//     re-render is triggered.
//  2. A narrower, feature-detected `tabs.onUpdated` filter (mirrors
//     background.js's own established pattern for the same API) so
//     irrelevant events don't even reach us as often. Defense in depth, not
//     the primary fix.

import { resolveLiveShare } from '../lib/liveShare.js';
import { hostnameFromUrl } from '../lib/origin.js';
import { isMeetingHost } from '../lib/meeting.js';
import { pickSidebarPresentTarget } from '../lib/launcher.js';
import { buildHudModel, hudModelsEqual } from '../lib/hud.js';

const MEET_TAB_QUERY = { url: 'https://meet.google.com/*' };
const LIVE_THUMBNAIL_REFRESH_MS = 4000;

let liveThumbnail = null;
let refreshTimer = null;
let lastRenderedModel = null;

// Bug fix (live operator report — "Stop presenting is a dead click" /
// "Remote Control buttons are dead clicks"): both handlers used to fire
// their message and discard the response entirely — no success
// confirmation, no failure notice, nothing. `stopResult` mirrors popup.js's
// own (already-correct) pattern, feeding lib/hud.js's `stopFallbackHint`
// (which sidebar.js never actually threaded through before this fix, so it
// was always null here regardless of what the click handler did).
// `enhancedUnlockNotice` is the equivalent transient signal for a declined/
// failed Enhanced Control prompt, which has no dedicated hud.js field.
// Both are folded into `render()`'s skip-guard key (see below) so a change
// that doesn't affect the underlying hud model still forces a real render —
// otherwise `hudModelsEqual` would (correctly, for its own purpose) skip the
// DOM rebuild and the notice would never actually appear.
let stopResult = null;
let enhancedUnlockNotice = null;

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'class') node.className = value;
    else if (key === 'onClick') node.addEventListener('click', value);
    else node.setAttribute(key, value);
  });
  children.forEach((child) => node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child));
  return node;
}

async function queryMeetingTabs() {
  try {
    return await browser.tabs.query(MEET_TAB_QUERY);
  } catch {
    return [];
  }
}

async function loadView() {
  const [tabs, stored, [activeTab], meetingTabs] = await Promise.all([
    browser.tabs.query({}),
    browser.storage.local.get({
      promotions: {},
      presentSession: null,
      lastNotice: null,
      cockpitNudge: false,
      deck: null,
      capabilities: { swapIntoPopupWindow: true, windowCaptureFollowsActiveTab: true },
      snapshot: null,
      enhancedControl: false,
    }),
    browser.tabs.query({ active: true, currentWindow: true }),
    queryMeetingTabs(),
  ]);

  // Bug fix (split-brain — see lib/liveShare.js#resolveLiveShare's header):
  // both "is anything live" and "is it a TabRelay-managed share" are now
  // resolved through the SAME function background.js's own action guards
  // use — no separately-encoded criterion here any more.
  const live = resolveLiveShare(stored, tabs);
  const sharingTab = live.sharingTab;
  const promo = live.promotion;

  const sharingHostname = sharingTab && sharingTab.url ? hostnameFromUrl(sharingTab.url) : null;
  const canStopInMeet = Boolean(sharingHostname && isMeetingHost(sharingHostname));

  const activeHostname = activeTab ? hostnameFromUrl(activeTab.url) : null;
  const isActiveMeetingHost = Boolean(activeHostname && isMeetingHost(activeHostname));

  // Bug fix: preview WHICH tab "Present"/"Stage" will act on (predictability
  // — see lib/launcher.js#pickSidebarPresentTarget's header for the revised,
  // two-tier semantics and why title/favicon may legitimately be unavailable
  // to show here: without an activeTab grant on that specific tab, Firefox
  // redacts it). Computed from data this same loadView() call already
  // fetched — no extra round trip, and background.js recomputes its own copy
  // fresh at click time rather than trusting this cached preview (same
  // "never trust stale UI state for the real action" discipline already used
  // elsewhere, e.g. deckCycle). Pass the FULL tab list (not just active
  // tabs) — the picker itself decides tier 1 (active-per-window) vs tier 2
  // (any tab) internally; pre-filtering to active-only here would silently
  // break tier 2 (see bug-fix-3: excluding by window used to break the
  // common single-window setup entirely).
  const presentTarget = pickSidebarPresentTarget(tabs, {
    meetingTabIds: meetingTabs.map((t) => t.id),
    promotedTabIds: Object.values(stored.promotions ?? {}).map((entry) => entry.hostedTabId),
  });

  return {
    stored,
    sharingTab,
    promo,
    activeTab,
    canStopInMeet,
    isActiveMeetingHost,
    meetingTabPresent: meetingTabs.length > 0,
    presentTarget,
  };
}

async function focusTab(tabId, windowId) {
  try {
    await browser.tabs.update(tabId, { active: true });
  } catch {
    // best-effort
  }
  try {
    await browser.windows.update(windowId, { focused: true });
  } catch {
    // best-effort
  }
}

async function goToMeeting(view) {
  const session = view.stored.presentSession;
  const attributed =
    session && view.promo && String(session.hostedWindowId) === String(view.promo.windowId) ? session.meetingTabId : null;

  if (attributed != null) {
    try {
      const meetingTab = await browser.tabs.get(attributed);
      await focusTab(meetingTab.id, meetingTab.windowId);
      return;
    } catch {
      // Meeting tab closed meanwhile — fall through to the sharing tab.
    }
  }

  if (view.sharingTab) await focusTab(view.sharingTab.id, view.sharingTab.windowId);
}

function cockpitActionHandler(actionId, view) {
  switch (actionId) {
    // Bug fix: these two ids are the idle-state primary action from
    // lib/hud.js (present-to-meeting / stage) — they used to fall through to
    // the no-op default below, which was the direct, immediate cause of
    // "Present this tab to your meeting does nothing when clicked in the
    // sidebar cockpit". They dispatch a DISTINCT message from the toolbar/
    // keyboard path ('presentFromSidebar', never 'fastShare') because
    // background.js's `runFastShare` decides its target from "the active tab
    // of the invoking window" — which, invoked from here, is always the
    // meeting tab itself (the cockpit lives in the meeting window, AC-306).
    // See background.js#runSidebarPresent for the sidebar-appropriate target
    // selection this needs instead.
    case 'present-to-meeting':
    case 'stage':
      return async () => {
        await browser.runtime.sendMessage({ type: 'presentFromSidebar' });
      };
    case 'swap':
      return async () => {
        await browser.runtime.sendMessage({ type: 'fastShare' });
      };
    case 'stop':
      return async () => {
        const res = await browser.runtime.sendMessage({ type: 'stopMeetPresenting', tabId: view.sharingTab.id });
        if (res && res.clicked) {
          stopResult = null;
          return;
        }
        // Bug fix: surface the failure instead of silently discarding it
        // (AC-223's manual-stop fallback hint) — mirrors popup.js's own
        // already-correct stopResult -> rerender handling.
        stopResult = res ?? { clicked: false, reason: 'no-result' };
        await render();
      };
    case 'go-to-meeting':
      return () => goToMeeting(view);
    case 'restore':
      return async () => {
        await browser.runtime.sendMessage({ type: 'restorePromoted', windowId: view.promo.windowId });
      };
    case 'deck-next':
      return async () => {
        await browser.runtime.sendMessage({ type: 'deckNext' });
      };
    case 'deck-prev':
      return async () => {
        await browser.runtime.sendMessage({ type: 'deckPrev' });
      };
    case 'enhanced-unlock':
      return async () => {
        // AC-333: called synchronously (no prior await) from the click
        // handler itself, so this is issued within the real user gesture.
        let granted = false;
        try {
          granted = await browser.permissions.request({ origins: ['<all_urls>'] });
          // On success, background.js's permissions.onAdded listener is the
          // single writer of `enhancedControl` — our storage.onChanged
          // listener re-renders once it lands (a real model change, so the
          // skip-guard won't suppress it).
        } catch (err) {
          console.warn('TabRelay: Enhanced Control request failed', err);
        }
        if (!granted) {
          // Bug fix: a declined (or failed) permission prompt used to leave
          // zero cockpit feedback — Firefox's own prompt UI is a one-time,
          // separate surface, not something the cockpit body ever echoed.
          enhancedUnlockNotice = 'Enhanced Control wasn’t turned on — nothing changed.';
          await render();
        }
      };
    default:
      if (actionId.startsWith('remote-')) {
        const remoteActionId = actionId.slice('remote-'.length);
        return async () => {
          await browser.runtime.sendMessage({ type: 'remoteAction', actionId: remoteActionId });
        };
      }
      return () => {};
  }
}

function renderConfidenceCard(confidence) {
  const card = el('section', { class: 'card confidence-card' });
  card.appendChild(el('h2', {}, ['Confidence check']));

  if (confidence.kind === 'live' || confidence.kind === 'snapshot') {
    card.appendChild(el('img', { class: 'confidence-thumb', src: confidence.dataUrl, alt: 'Preview of the shared tab' }));
  } else if (confidence.kind === 'title-favicon') {
    const row = el('div', { class: 'confidence-title-row' });
    if (confidence.favIconUrl) row.appendChild(el('img', { src: confidence.favIconUrl, alt: '', width: '16', height: '16' }));
    row.appendChild(el('span', {}, [confidence.title ?? 'Untitled tab']));
    card.appendChild(row);
  } else {
    card.appendChild(el('p', { class: 'hint' }, ['No preview available yet.']));
  }

  card.appendChild(el('p', { class: 'confidence-label' }, [confidence.label]));
  return card;
}

function renderDeckStrip(deck, view) {
  const section = el('section', { class: 'card deck-strip' });
  const prevBtn = el('button', { onClick: cockpitActionHandler('deck-prev', view), ...(deck.canPrev ? {} : { disabled: 'disabled' }) }, ['◀ Prev']);
  const count = el('span', { class: 'deck-count' }, [deck.total > 0 ? `${deck.current} of ${deck.total}` : 'No deck yet']);
  const nextBtn = el('button', { onClick: cockpitActionHandler('deck-next', view), ...(deck.canNext ? {} : { disabled: 'disabled' }) }, ['Next ▶']);
  section.appendChild(prevBtn);
  section.appendChild(count);
  section.appendChild(nextBtn);

  const wrapper = el('div', {}, [section]);
  const addBtn = el(
    'button',
    {
      class: 'secondary',
      onClick: async () => {
        await browser.runtime.sendMessage({ type: 'addToDeck' });
      },
    },
    ['Add this tab to the deck'],
  );
  wrapper.appendChild(addBtn);
  if (deck.notice) wrapper.appendChild(el('p', { class: 'notice' }, [deck.notice]));
  return wrapper;
}

function renderRemoteRow(remote, view) {
  const section = el('section', { class: 'card' });
  section.appendChild(el('h2', {}, ['Remote control']));

  const baseGrid = el('div', { class: 'remote-grid' });
  remote.base.forEach((action) => {
    baseGrid.appendChild(el('button', { onClick: cockpitActionHandler(`remote-${action.id.replace('remote-', '')}`, view) }, [action.label]));
  });
  section.appendChild(baseGrid);

  if (remote.enhanced.locked) {
    section.appendChild(
      el('div', { class: 'locked-overlay' }, [
        el('p', { class: 'hint' }, [remote.enhanced.unlockCopy]),
        el('button', { class: 'secondary', onClick: cockpitActionHandler(remote.enhanced.unlockAction.id, view) }, [
          remote.enhanced.unlockAction.label,
        ]),
      ]),
    );
  } else {
    const enhancedGrid = el('div', { class: 'remote-grid' });
    remote.enhanced.actions.forEach((action) => {
      enhancedGrid.appendChild(el('button', { onClick: cockpitActionHandler(`remote-${action.id.replace('remote-', '')}`, view) }, [action.label]));
    });
    section.appendChild(enhancedGrid);
  }

  return section;
}

function renderPresentPreview(presentTarget) {
  // Bug fix (predictability, per the live operator report): show WHICH tab
  // "Present"/"Stage" will act on, so the action is never a surprise.
  // Honest either way — we never fake a title/favicon we can't actually
  // read (same "never fake it" principle as AC-325's confidence-card
  // fallback): without an activeTab grant on the candidate tab (a sidebar
  // gesture never grants one), Firefox itself redacts its title/favIconUrl,
  // so there may genuinely be nothing to show beyond "a tab exists". Copy is
  // deliberately silent on WHERE the tab lives (same window or another one)
  // — the picker's tier 1 can land on either (bug-fix-3: it used to wrongly
  // claim "another window" always, which stopped being true once the
  // exclusion became tab-level instead of window-level).
  if (presentTarget && (presentTarget.title || presentTarget.favIconUrl)) {
    return el('p', { class: 'hint' }, [`Presents: ${presentTarget.title ?? 'Untitled tab'}`]);
  }
  if (presentTarget) {
    return el('p', { class: 'hint' }, ['Presents your most recently used tab.']);
  }
  return el('p', { class: 'hint' }, ['Open a content tab, then press Present here.']);
}

function renderModel(model, view) {
  const app = document.getElementById('app');
  app.replaceChildren();

  app.appendChild(el('div', { class: 'head' }, [el('span', { class: `dot ${model.live ? 'live' : 'idle'}` }), el('h1', {}, ['TabRelay cockpit'])]));
  app.appendChild(
    el('p', { class: `banner ${model.banner.tone}` }, [
      model.banner.detail ? `${model.banner.text} · ${model.banner.detail}` : model.banner.text,
    ]),
  );

  if (model.notice) app.appendChild(el('p', { class: 'notice' }, [model.notice]));
  if (model.stopFallbackHint) app.appendChild(el('p', { class: 'notice' }, [model.stopFallbackHint]));
  if (enhancedUnlockNotice) {
    app.appendChild(el('p', { class: 'notice' }, [enhancedUnlockNotice]));
    enhancedUnlockNotice = null; // transient — shown once, then cleared
  }

  if (model.confidence) app.appendChild(renderConfidenceCard(model.confidence));
  if (model.deck) app.appendChild(renderDeckStrip(model.deck, view));
  if (model.remote) app.appendChild(renderRemoteRow(model.remote, view));

  if (model.primaryAction && (model.primaryAction.id === 'present-to-meeting' || model.primaryAction.id === 'stage')) {
    app.appendChild(renderPresentPreview(view.presentTarget));
  }

  if (model.actions.length > 0) {
    const actions = el('div', { class: 'actions' });
    model.actions
      .filter((a) => !a.id.startsWith('deck-')) // deck-next/prev already live in the strip above
      .forEach((action) => {
        const isPrimary = model.primaryAction && action.id === model.primaryAction.id;
        actions.appendChild(el('button', { class: isPrimary ? 'primary' : 'secondary', onClick: cockpitActionHandler(action.id, view) }, [action.label]));
      });
    app.appendChild(actions);
  }

  if (model.hint) app.appendChild(el('p', { class: 'hint' }, [model.hint]));
}

function manageLiveThumbnailRefresh(view) {
  const shouldRun = Boolean(view.promo) && view.stored.enhancedControl;

  if (shouldRun && !refreshTimer) {
    refreshTimer = setInterval(async () => {
      const res = await browser.runtime.sendMessage({ type: 'refreshLiveThumbnail' }).catch(() => null);
      if (res && res.ok && res.dataUrl) {
        liveThumbnail = { dataUrl: res.dataUrl, ts: Date.now() };
        render().catch(() => {});
      }
    }, LIVE_THUMBNAIL_REFRESH_MS);
  } else if (!shouldRun && refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
    liveThumbnail = null;
  }
}

async function render() {
  const view = await loadView();
  const model = buildHudModel({
    surface: 'sidebar',
    sharingTab: view.sharingTab,
    promo: view.promo,
    isActiveMeetingHost: view.isActiveMeetingHost,
    meetingTabPresent: view.meetingTabPresent,
    canStopInMeet: view.canStopInMeet,
    lastNotice: view.stored.lastNotice,
    stopResult,
    deck: view.stored.deck,
    capabilities: view.stored.capabilities,
    hasEnhancedControl: view.stored.enhancedControl,
    snapshot: view.stored.snapshot,
    liveThumbnail,
  });

  // The actual fix for "renders but every button is unresponsive" — see the
  // file header. Most re-render triggers (tab churn unrelated to TabRelay's
  // own state) produce an IDENTICAL model; skip the DOM rebuild entirely
  // when that's the case, so interactive elements are never torn down out
  // from under an in-progress click.
  //
  // `presentTarget`/`stopResult`/`enhancedUnlockNotice` are folded into the
  // comparison too, even though the first isn't part of the hud model and
  // the latter two only affect it conditionally — all three are the kind of
  // thing a click handler sets locally (not always reflected in storage),
  // and skipping the rebuild whenever the built MODEL alone happens to be
  // unchanged would otherwise leave that feedback silently stale or, worse,
  // never shown at all (the exact "dead click" bug this whole fix targets).
  const renderKey = { model, presentTarget: view.presentTarget, stopResult, enhancedUnlockNotice };
  if (hudModelsEqual(renderKey, lastRenderedModel)) {
    manageLiveThumbnailRefresh(view);
    return;
  }
  lastRenderedModel = renderKey;

  renderModel(model, view);
  manageLiveThumbnailRefresh(view);
}

function scheduleRerender() {
  render().catch(() => {});
}

// Persistent surface: re-render reactively rather than once. storage.onChanged
// covers every state mutation background.js makes (promotions, deck,
// enhancedControl, snapshot, ...); the tab listeners cover things that change
// which tab/window is "active" without touching storage (e.g. switching to
// the meeting tab). `hudModelsEqual` above (not the filter below) is what
// guarantees a no-op event never touches the DOM; the filter here is just
// defense in depth so most irrelevant events don't even reach us — same
// feature-detected-filter pattern background.js already uses for
// `sharingState`.
browser.storage.onChanged.addListener(scheduleRerender);
browser.tabs.onActivated.addListener(scheduleRerender);
try {
  browser.tabs.onUpdated.addListener(scheduleRerender, { properties: ['sharingState', 'url', 'title'] });
} catch (err) {
  console.warn('TabRelay sidebar: filtered tabs.onUpdated unsupported, falling back to unfiltered', err);
  browser.tabs.onUpdated.addListener(scheduleRerender);
}

render().catch((err) => {
  console.error('TabRelay sidebar render failed', err);
  const app = document.getElementById('app');
  if (app) app.textContent = 'TabRelay hit an error loading its state.';
});
