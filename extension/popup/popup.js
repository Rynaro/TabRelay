// popup.js — TabRelay HUD (AC-C1..AC-C4) + Fast Share entry (primary button,
// mirrors the keyboard command per AC-A3).
//
// Reads storage/tabs directly; only sends a message to background.js for the
// two actions that mutate shared state (fastShare, restorePromoted) — see
// the single-writer note in background.js.

import { isSharing, describeSharingState } from '../lib/sharing.js';
import { findPromotionByTabId } from '../lib/promotions.js';
import { hostnameFromUrl } from '../lib/origin.js';
import { getStagedShape } from '../lib/shape.js';

const NOTICE_TTL_MS = 20 * 1000;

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

async function loadView() {
  const [tabs, stored, [activeTab]] = await Promise.all([
    browser.tabs.query({}),
    browser.storage.local.get({ origins: {}, promotions: {}, lastNotice: null }),
    browser.tabs.query({ active: true, currentWindow: true }),
  ]);

  const sharingTabs = tabs.filter(isSharing);
  const capturingTab = sharingTabs[0] ?? null;
  const promo = capturingTab ? findPromotionByTabId(stored.promotions, capturingTab.id) : null;

  return { stored, capturingTab, promo, activeTab };
}

function renderSharing({ capturingTab, promo }) {
  const app = document.getElementById('app');
  app.replaceChildren();

  app.appendChild(
    el('div', { class: 'banner live' }, [el('span', { class: 'dot' }), describeSharingState(capturingTab.sharingState)]),
  );

  app.appendChild(
    el('p', { class: 'hint' }, [
      // No "tabs" permission -> no title available; be explicit about why.
      'A tab is sharing. TabRelay does not hold the "tabs" permission, so it cannot show that tab’s title — only that it exists.',
    ]),
  );

  const actions = el('div', { class: 'actions' });

  actions.appendChild(
    el(
      'button',
      {
        class: 'primary',
        onClick: async () => {
          await browser.tabs.update(capturingTab.id, { active: true });
          await browser.windows.update(capturingTab.windowId, { focused: true });
          window.close();
        },
      },
      ['Return to capturing tab'],
    ),
  );

  if (promo) {
    actions.appendChild(
      el(
        'button',
        {
          onClick: async () => {
            await browser.runtime.sendMessage({ type: 'restorePromoted', windowId: promo.windowId });
            window.close();
          },
        },
        ['Restore promoted tab'],
      ),
    );
  }

  actions.appendChild(
    el(
      'button',
      {
        onClick: async () => {
          await browser.tabs.update(capturingTab.id, { active: true });
          await browser.windows.update(capturingTab.windowId, { focused: true });
          window.close();
        },
      },
      ['Stop sharing'],
    ),
  );

  app.appendChild(actions);

  app.appendChild(
    el('p', { class: 'hint' }, [
      // AC-C4 honest stop.
      'TabRelay cannot end the capture itself (zero page-script injection by design). "Stop sharing" focuses the capturing tab — use Firefox’s native sharing indicator or the meeting’s own control to actually stop.',
    ]),
  );
}

function renderIdle({ stored, activeTab }) {
  const app = document.getElementById('app');
  app.replaceChildren();

  app.appendChild(el('h1', {}, ['TabRelay']));

  const notice = stored.lastNotice;
  if (notice && Date.now() - notice.ts < NOTICE_TTL_MS) {
    app.appendChild(el('div', { class: 'notice' }, [notice.reason]));
  }

  const hostname = activeTab ? hostnameFromUrl(activeTab.url) : null;
  const staged = hostname ? getStagedShape(stored.origins, hostname) : null;
  if (staged) {
    app.appendChild(
      el('p', { class: 'hint' }, [`Remembered for this site: last shared as "${staged.shape}".`]),
    );
  }

  app.appendChild(
    el(
      'button',
      {
        class: 'primary',
        onClick: async () => {
          await browser.runtime.sendMessage({ type: 'fastShare' });
          window.close();
        },
      },
      ['Fast Share'],
    ),
  );

  app.appendChild(
    el('p', { class: 'hint' }, [
      'Promotes the current tab into its own window so your next native-picker click lands on it. Keyboard shortcut runs the same path (see Options to remap).',
    ]),
  );

  const footer = el('footer');
  footer.appendChild(
    el(
      'button',
      { class: 'link', onClick: () => browser.runtime.openOptionsPage() },
      ['Options'],
    ),
  );
  app.appendChild(footer);
}

async function render() {
  const view = await loadView();
  if (view.capturingTab) {
    renderSharing(view);
  } else {
    renderIdle(view);
  }
}

render().catch((err) => {
  console.error('TabRelay popup render failed', err);
  const app = document.getElementById('app');
  if (app) app.textContent = 'TabRelay hit an error loading its state.';
});
