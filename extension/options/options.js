// options.js — the slimmed options surface: remap shortcuts, the auto-return
// toggle (v2, S5/AC-241/242 — the v1 per-origin memory viewer/clear button
// is gone entirely along with the retired shape-memory module), and (v3,
// S5/AC-335) the Enhanced Control status + revoke row. Unlocking Enhanced
// Control itself must happen from a cockpit gesture (AC-333) — this page
// only ever *revokes* it, via `browser.permissions.remove`, which needs no
// gesture. `enhancedControl` in storage.local is background.js's own
// permissions.onAdded/onRemoved-synced mirror; this page reads it for
// display but the actual grant truth is `browser.permissions`.
//
// Reads/writes storage.local directly for `settings` (no stateful races with
// background.js: this page is the only writer of it).

const autoReturnCheckbox = document.getElementById('auto-return');
const status = document.getElementById('status');
const enhancedStateEl = document.getElementById('enhanced-state');
const enhancedRevokeBtn = document.getElementById('enhanced-revoke');
const enhancedHint = document.getElementById('enhanced-hint');

async function loadSettings() {
  const { settings } = await browser.storage.local.get({ settings: { autoReturnToMeeting: true } });
  autoReturnCheckbox.checked = settings?.autoReturnToMeeting !== false;
}

async function loadEnhancedControlStatus() {
  let granted = false;
  try {
    granted = await browser.permissions.contains({ origins: ['<all_urls>'] });
  } catch (err) {
    console.warn('TabRelay: could not read the Enhanced Control grant', err);
  }
  enhancedStateEl.textContent = granted ? 'on' : 'off';
  enhancedRevokeBtn.hidden = !granted;
  enhancedHint.hidden = granted;
}

document.getElementById('remap').addEventListener('click', async () => {
  if (browser.commands && typeof browser.commands.openShortcutSettings === 'function') {
    try {
      await browser.commands.openShortcutSettings();
      return;
    } catch (err) {
      console.warn('TabRelay: openShortcutSettings failed', err);
    }
  }
  document.getElementById('remap-fallback').hidden = false;
});

autoReturnCheckbox.addEventListener('change', async () => {
  const { settings } = await browser.storage.local.get({ settings: { autoReturnToMeeting: true } });
  await browser.storage.local.set({
    settings: { ...settings, autoReturnToMeeting: autoReturnCheckbox.checked },
  });
  status.textContent = autoReturnCheckbox.checked
    ? 'TabRelay will refocus the meeting tab when a share ends.'
    : 'TabRelay will leave focus where it is when a share ends.';
});

enhancedRevokeBtn.addEventListener('click', async () => {
  // AC-335: revoking needs no gesture-preserving ceremony — permissions.remove
  // works from anywhere. background.js's permissions.onRemoved listener syncs
  // storage.local's `enhancedControl` mirror; we just re-read the real grant.
  try {
    await browser.permissions.remove({ origins: ['<all_urls>'] });
  } catch (err) {
    console.warn('TabRelay: Enhanced Control revoke failed', err);
  }
  await loadEnhancedControlStatus();
});

loadSettings().catch((err) => console.error('TabRelay: failed to load settings', err));
loadEnhancedControlStatus().catch((err) => console.error('TabRelay: failed to load Enhanced Control status', err));
