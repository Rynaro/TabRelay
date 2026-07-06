// popup.js — TabRelay's cozy cockpit popup (S4 redesign, AC-231..234).
//
// A thin renderer: all state-classification logic lives in the pure
// `lib/hud.js#buildHudModel`; this file only gathers plain data (tabs/
// storage), builds the model, and turns it into DOM + browser.* calls.
//
// Reads storage/tabs directly; only sends a message to background.js for the
// actions that mutate shared state (fastShare, restorePromoted,
// stopMeetPresenting) — see the single-writer note in background.js.

import { resolveLiveShare } from '../lib/liveShare.js';
import { hostnameFromUrl } from '../lib/origin.js';
import { isMeetingHost } from '../lib/meeting.js';
import { buildHudModel } from '../lib/hud.js';

const MEET_TAB_QUERY = { url: 'https://meet.google.com/*' };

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
    browser.storage.local.get({ promotions: {}, presentSession: null, lastNotice: null, cockpitNudge: false }),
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

  // With the Meet host permission, a presenting Meet tab's `url` is visible
  // (host permissions expose url without the "tabs" permission) — that's the
  // only case where a real Stop is possible.
  const sharingHostname = sharingTab && sharingTab.url ? hostnameFromUrl(sharingTab.url) : null;
  const canStopInMeet = Boolean(sharingHostname && isMeetingHost(sharingHostname));

  const activeHostname = activeTab ? hostnameFromUrl(activeTab.url) : null;
  const isActiveMeetingHost = Boolean(activeHostname && isMeetingHost(activeHostname));

  return {
    stored,
    sharingTab,
    promo,
    activeTab,
    canStopInMeet,
    isActiveMeetingHost,
    meetingTabPresent: meetingTabs.length > 0,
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
      window.close();
      return;
    } catch {
      // Meeting tab closed meanwhile — fall through to the sharing tab.
    }
  }

  await focusTab(view.sharingTab.id, view.sharingTab.windowId);
  window.close();
}

function actionHandler(action, view, rerender) {
  switch (action.id) {
    case 'present-to-meeting':
    case 'stage':
    case 'swap':
      return async () => {
        await browser.runtime.sendMessage({ type: 'fastShare' });
        window.close();
      };
    case 'stop':
      return async () => {
        const res = await browser.runtime.sendMessage({ type: 'stopMeetPresenting', tabId: view.sharingTab.id });
        if (res && res.clicked) {
          window.close();
          return;
        }
        await rerender(res);
      };
    case 'go-to-meeting':
      return () => goToMeeting(view);
    case 'restore':
      return async () => {
        await browser.runtime.sendMessage({ type: 'restorePromoted', windowId: view.promo.windowId });
        window.close();
      };
    case 'open-cockpit':
      // AC-307: PF-6 false (or the user closed it) — a manual retry, still
      // within this click's own gesture.
      return async () => {
        await browser.runtime.sendMessage({ type: 'openCockpit' });
        window.close();
      };
    default:
      return () => {};
  }
}

function renderModel(model, view, rerender) {
  const app = document.getElementById('app');
  app.replaceChildren();

  const head = el('div', { class: 'head' }, [
    el('span', { class: `dot ${model.live ? 'live' : 'idle'}` }),
    el('h1', {}, ['TabRelay']),
  ]);
  app.appendChild(head);

  app.appendChild(
    el('p', { class: `banner ${model.banner.tone}` }, [
      model.banner.detail ? `${model.banner.text} · ${model.banner.detail}` : model.banner.text,
    ]),
  );

  if (model.notice) {
    app.appendChild(el('p', { class: 'notice' }, [model.notice]));
  }

  if (model.stopFallbackHint) {
    app.appendChild(el('p', { class: 'notice' }, [model.stopFallbackHint]));
  }

  if (model.actions.length > 0) {
    const actions = el('div', { class: 'actions' });
    model.actions.forEach((action) => {
      const isPrimary = model.primaryAction && action.id === model.primaryAction.id;
      actions.appendChild(
        el(
          'button',
          {
            class: isPrimary ? 'primary' : 'secondary',
            onClick: actionHandler(action, view, rerender),
          },
          [action.label],
        ),
      );
    });
    app.appendChild(actions);
  }

  if (model.hint) {
    app.appendChild(el('p', { class: 'hint' }, [model.hint]));
  }

  const footer = el('footer');
  footer.appendChild(el('button', { class: 'link', onClick: () => browser.runtime.openOptionsPage() }, ['Options']));
  app.appendChild(footer);
}

async function render(stopResult = null) {
  const view = await loadView();
  const model = buildHudModel({
    surface: 'popup',
    sharingTab: view.sharingTab,
    promo: view.promo,
    isActiveMeetingHost: view.isActiveMeetingHost,
    meetingTabPresent: view.meetingTabPresent,
    canStopInMeet: view.canStopInMeet,
    lastNotice: view.stored.lastNotice,
    cockpitNudge: view.stored.cockpitNudge,
    stopResult,
  });

  const rerender = (nextStopResult) => render(nextStopResult);
  renderModel(model, view, rerender);
}

render().catch((err) => {
  console.error('TabRelay popup render failed', err);
  const app = document.getElementById('app');
  if (app) app.textContent = 'TabRelay hit an error loading its state.';
});
