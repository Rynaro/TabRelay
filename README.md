# TabRelay

A small, local-only Firefox MV3 WebExtension that reduces screen-sharing friction to the minimum viable set:

- **A — Fast Share Launcher.** One toolbar click or keyboard shortcut promotes the current tab into its own focused, chrome-stripped window, so the very next click in Firefox's native share picker lands on it.
- **B — Share Picker QoL (staging, not replacement).** TabRelay cannot touch Firefox's native `getDisplayMedia()` picker, so it stages the environment instead and remembers, per site, the last share *shape* you used (`tab-promoted-window` | `window` | `screen`), pre-staging it next time.
- **C — Presenter Continuity HUD.** A toolbar badge and popup driven purely by Firefox's `tabs.Tab.sharingState` — zero page-script injection — keep the meeting reachable while you're sharing.

TabRelay is **not** a meeting tool: no recording, no chat, no layout manager, no cloud, no account, no telemetry, no network calls anywhere in the code. Firefox-first only.

## Why this exists (and what it can't do)

Firefox has no per-tab screen capture. `getDisplayMedia()` only offers *windows* and *screens* to the user — there is no `tabCapture`, no `preferCurrentTab`, no `CaptureController`, and extensions cannot restyle, reorder, pre-select, or bypass the native picker. That is the root cause of "sharing the wrong thing" friction, and it is **not** fixable at the extension layer. TabRelay does not fight the picker — it stages the environment (promote the tab you want to share into its own window) so the correct choice in the native picker is the obvious, singular one.

## Permissions (exactly three, zero `host_permissions`)

| Permission | Why TabRelay needs it | What it does NOT grant |
|---|---|---|
| `activeTab` | Lets the launcher read the active tab's URL (to derive the per-origin memory key) and run the one-shot `document.title` prefix injection, both scoped to the tab the user just acted on. | No standing access to any page; no access to tabs the user hasn't just interacted with via the toolbar/keyboard command. |
| `storage` | Persists `origins` (per-hostname remembered share shape) and `promotions` (the bookkeeping needed to reverse a tab→window promotion) in `storage.local`, since MV3 event pages can be unloaded at any time. | Nothing syncs; nothing leaves the device; `storage.sync` is never used. |
| `scripting` | Runs the one-shot title-prefix/-restore script against the promoted tab (`browser.scripting.executeScript`), scoped by `activeTab` — no `host_permissions` needed for this. | No persistent content script, no `getDisplayMedia` wrapping, no ability to run on arbitrary pages. |

**Deliberately excluded:** `host_permissions` (any origin), `tabs` (see Q3 below — dropped entirely once we confirmed `sharingState` doesn't require it), `webRequest`, `nativeMessaging`, and anything network-related. `commands` and `action` are manifest keys, not permissions — they never prompt.

## Assumptions and verified platform facts

The originating spec (`.spectra/changes/tabrelay-mvp-spec/spec.md`) flagged four load-bearing open questions (Q1–Q4). Post-spec research against primary sources (MDN/Firefox source, 2026-07-03) resolved all four; they **override** the spec's tentative framing and drove the implementation below.

1. **Q1 — CONFIRMED.** `browser.windows.create({tabId, type:"popup"})` adopts an existing tab into a chrome-stripped window (no tab strip, no address bar — the OS titlebar remains). It must never be combined with `url` or `allowScriptsToClose`, and incognito/`cookieStoreId` must match. `background.js#promoteTab` feature-detects this and falls back to `type:"normal"` if `windows.create` throws (R1 mitigation — e.g. a private-window / cookieStoreId mismatch on older Firefox).
2. **Q2 — REFUTED (ordering constraint).** The `activeTab` grant does **not** survive tab adoption into the new window — it's keyed to the pre-move native tab element, and nothing copies it to the new wrapper. Consequence: `promoteTab` reads `tab.url` and runs the title-prefix `scripting.executeScript` **before** calling `windows.create`, synchronously in the same handler. Title restoration on demotion is therefore **best-effort only** (see "Honest limitations" below) — we do not escalate to `host_permissions` to fix this.
3. **Q3 — CONFIRMED, permission dropped.** `tabs.Tab.sharingState` is readable with **no permission at all** — it flows through `tabs.query()` results and `tabs.onUpdated` unconditionally. Only `url`/`title`/`favIconUrl` are gated behind the `tabs` permission. Final permission set is therefore `activeTab` + `storage` + `scripting` — no `tabs`. Consequence: the HUD cannot show the capturing tab's title; it shows "a tab is sharing" plus a jump-to-tab button. That is an accepted MVP tradeoff, not a bug.
4. **Q4 — CONFIRMED, fidelity upgrade.** `sharingState.screen` is `"Screen" | "Window" | "Application"` (or `undefined`); `camera`/`microphone` are booleans. `tabs.onUpdated` supports a `properties: ["sharingState"]` filter in Firefox (valid despite MDN omitting it from the docs) — `background.js` feature-detects this and falls back to an unfiltered listener if registration throws. **Caveat:** `sharingState` is Firefox-only and no longer documented on MDN; every accessor in `extension/lib/sharing.js` is absence-tolerant (optional chaining, never throws) so a future Firefox change degrades gracefully instead of crashing the event page.

Other documented simplifications:

- **Origin key = plain hostname, not eTLD+1.** `extension/lib/origin.js` keys per-origin memory by `new URL(tab.url).hostname` (e.g. `meet.google.com`), not a public-suffix-aware registrable domain. We deliberately avoid vendoring a public-suffix-list dependency to keep the extension dependency-free and the permission surface minimal. Consequence: `app.example.com` and `beta.example.com` are treated as distinct origins. The named meeting targets (meet.google.com, `*.zoom.us`, teams.microsoft.com) each expose one stable hostname for the actual call UI, so this does not degrade the primary use case.
- **Shape enum has no dedicated camera/mic-only bucket.** The spec's 3-value enum (`tab-promoted-window | window | screen`) has no slot for "camera/mic only, no screen surface." `extension/lib/shape.js#deriveShape` collapses that case into `"window"` (documented, tested).
- **MV3 background is an event page, not a service worker.** `manifest.json` uses `"background": {"scripts": ["background.js"], "type": "module"}` (Firefox's ES-module background scripts, requiring Firefox 112+ — see `strict_min_version` below). This lets `background.js`, `popup/popup.js`, `options/options.js`, and the Node test suite all `import` the exact same `extension/lib/*.js` files with **no bundler**.
- **`strict_min_version: "112.0"`.** Firefox 112 is the actual minimum for ES-module background scripts (`background.type`), which this extension unconditionally relies on. `commands.openShortcutSettings()` (used by the Options page's "Open shortcut settings" button) additionally requires Firefox 137+; that call is feature-detected (`typeof browser.commands.openShortcutSettings === 'function'`) with a plain-text fallback ("go to about:addons…"), so it degrades gracefully on 112–136 rather than raising the floor for the whole extension over one convenience button. `npx web-ext lint` flags this API gap as two `INCOMPATIBLE_API` warnings — justified, not fixed, for that reason.

## The toolbar-click / HUD-popup conflict — resolved

The spec called out a real UX conflict: `action.onClicked` (toolbar launcher) and `default_popup` (HUD) both want the same toolbar icon click. TabRelay resolves it by **dynamically switching the popup based on live sharing state** (`background.js#refreshBadgeAndPopup`):

- **Nothing sharing:** no popup is set → clicking the toolbar icon fires `action.onClicked` directly → runs the identical Fast Share launcher path as the keyboard command (AC-A3 toolbar/keyboard parity, literally).
- **Something sharing:** the popup is set to `popup/popup.html` → clicking the toolbar icon opens the HUD (AC-C2), which itself contains no separate Fast Share button (there is nothing useful to fast-share into while already sharing).

This was chosen over the spec's other named option ("always open the popup; launcher is the popup's primary button + the keyboard command") because it gives a literal, no-extra-click toolbar launcher parity with the keyboard shortcut, while still surfacing the HUD at the one moment it matters (while sharing) — the natural real-world case where you'd want to check state.

**CF-2 addendum (2026-07-03):** the initial build stored the AC-A2 one-line "why promotion was skipped" reason (`lastNotice`) and rendered it only in the idle HUD popup — but that popup is exactly the thing the toolbar-click/popup design above keeps unset while idle, so the reason was unreachable from the toolbar in normal use. Fixed by surfacing the reason directly on the action button instead, with **no new permission** (no `notifications`, no `alarms`): `background.js#flashNotice` sets a temporary badge marker (`"!"`) and an `action.setTitle` tooltip carrying the reason, then reverts to the *real* steady state after a short flash window (`NOTICE_FLASH_MS`, 8s) by re-running the same `refreshBadgeAndPopup()` logic that normally drives the badge — never a hardcoded "blank" revert. That matters because a skip can happen while a *different* tab is actively sharing (e.g. the keyboard shortcut pressed on the meeting tab itself, or on a pinned tab, while the LIVE badge should stay up) — the revert always recomputes from live state, so it restores "LIVE" in that case instead of clobbering it. If the event page is suspended before the flash's `setTimeout` fires, the next wake's `reconcileOnWake()` recomputes the same correct steady state anyway (an existing safety net), so no `alarms` permission is needed for reliability either. The idle popup still renders `lastNotice` as a secondary, best-effort channel for the rare case it is reached directly (e.g. via `about:debugging` inspection).

## Privacy stance

- **No network requests anywhere in this codebase.** Grep-able fact: there is no `fetch`, `XMLHttpRequest`, or `navigator.sendBeacon` call anywhere under `extension/`.
- **No `host_permissions`, no telemetry, no analytics, no third-party libraries.**
- **Everything lives in `storage.local`,** shaped as:
  ```json
  {
    "origins": { "<hostname>": { "shape": "tab-promoted-window|window|screen", "observedKind": "Screen|Window|Application|null", "lastUsed": 1735900000000 } },
    "promotions": { "<windowId>": { "tabId": 12, "originWindowId": 3, "originIndex": 1, "originalTitle": "…" } },
    "pendingLaunch": { "hostname": "...", "tabId": 12, "ts": 1735900000000 } | null,
    "lastNotice": { "reason": "...", "ts": 1735900000000 } | null
  }
  ```
  `origins`/`promotions` are the two keys named in the spec's state model; `pendingLaunch`/`lastNotice` are small operational bookkeeping (attributing an eventual share to the launch that triggered it, and surfacing the AC-A2 one-line reason) — never URLs, page content, or identifiers.
- **User-clearable.** Options → "Clear remembered origins" wipes the `origins` map immediately. Uninstalling the extension removes everything (`storage.local` is extension-scoped).

## Honest-stop limitation (AC-C4)

This is a **zero-injection MVP by design** — TabRelay never wraps `getDisplayMedia` and never holds a MediaStreamTrack handle, so it has no way to end an active capture programmatically. The HUD's "Stop sharing" button **focuses the capturing tab** and its copy states plainly that you must use Firefox's own sharing indicator (the icon in the tab bar / toolbar) or the meeting app's own control to actually stop. A true in-extension stop is a named Phase 2 candidate (`P2-1`, content-script `getDisplayMedia` wrapping, per-origin opt-in with `host_permissions`) — explicitly out of scope here.

Title restoration after demotion has the same shape of limitation (see Q2 above): it's attempted best-effort via `scripting.executeScript`, but since `activeTab` typically will not have survived the earlier promotion and the promoted popup window has no toolbar/action button to refresh the grant, it may silently no-op. Most single-page apps re-title themselves on their own anyway; the lone popup window is distinct on its own regardless of title-prefix success (AC-B3 graceful degradation).

## Layout

```
extension/
  manifest.json          MV3 manifest — permissions, background, action, commands, options_ui
  background.js           thin browser.* wiring (imports extension/lib/*)
  lib/                    pure, unit-tested decision logic (no browser.* calls)
    origin.js              hostname derivation
    promotability.js       "can this tab be promoted?" rules (AC-A1/AC-A2)
    launcher.js            promote-vs-direct decision (AC-A1/AC-A2/AC-B1/AC-B2)
    shape.js                per-origin shape memory + derivation from sharingState
    promotions.js           promotion-map bookkeeping/reconciliation (AC-C3)
    sharing.js              sharingState predicates/formatting (AC-C1/AC-C2)
    state.js                storage.local default shape + merge helper
  popup/                  HUD popup (badge companion) — popup.html/js/css
  options/                tiny options surface — remap shortcut, clear memory
  icons/                  placeholder SVG icons (16/32/48/128)
package.json              devDependency: web-ext only
test/                     node:test suite (zero extra deps)
```

## Development

```sh
npm install          # installs the one devDependency, web-ext
npm test             # runs extension/lib/*.js + background.js wiring tests (node:test)
npm run lint          # npx web-ext lint --source-dir extension
npm start             # npx web-ext run --source-dir extension  (launches a real Firefox instance)
npm run build          # npx web-ext build --source-dir extension  (produces a .xpi for manual install)
```

### Test strategy

- `extension/lib/*.js` is pure (no `browser.*` calls) and exhaustively unit-tested in `test/*.test.js` — origin-key derivation, promotability rules, the promote-vs-direct launch decision, shape recording/derivation, and promotion-map reconciliation.
- `test/background.integration.test.js` exercises `background.js` itself against a small hand-rolled `browser.*` mock (no extra dependency) for the primary end-to-end flow: Fast Share promotes a viable tab → `sharingState` going active records the staged shape and flips the badge → `sharingState` going inactive auto-demotes (tab restored, popup window closed, no orphaned bookkeeping) → wake-time reconciliation drops any stale promotion pointing at a window that no longer exists.
- Everything else (the real native share picker, real window chrome, real Firefox commands/shortcuts UI) is out of scope for automated testing — see "Manual smoke test" below.

## Manual smoke test (for the human / checker)

TabRelay claims no AMO signing and no live-browser E2E automation — the following is a manual checklist to run in an actual Firefox instance (`npm start` launches one via `web-ext run`):

1. **AC-A1 / AC-A3** — On a normal page (e.g. `https://meet.google.com`), press the toolbar icon (nothing sharing yet) and separately the `Ctrl+Alt+S` shortcut on another normal tab: both should promote the tab into its own chrome-stripped window.
2. **AC-A2** — Try Fast Share on a pinned tab, an `about:` page, and (while another tab is sharing) the tab that is itself sharing: each should skip promotion and merely focus that tab.
3. **AC-B1/AC-B2** — Complete a real share (open the native picker via the site's own "Share screen" button and pick the promoted window), let it run a few seconds, stop it, then run Fast Share again on the same origin: it should auto-promote again (shape remembered as `tab-promoted-window`).
4. **AC-B3** — With a tab promoted, open the native picker and confirm the promoted window is visually unambiguous (lone popup, `🎯 SHARING — …` title prefix).
5. **AC-C1** — Watch the toolbar badge flip to "LIVE" within about one event once a real share starts, and clear once it stops.
6. **AC-C2/AC-C4** — Open the popup while sharing: confirm "Return to capturing tab", "Restore promoted tab" (if applicable), and "Stop sharing" (focuses the tab; copy explains you must use Firefox's own indicator).
7. **AC-C3** — Close the promoted popup window directly (not via Restore) and confirm no residual entry lingers (Options page "Clear remembered origins" area is for `origins`, but you can also inspect `about:debugging` → Inspect → storage.local to confirm `promotions` is empty after reconciliation).
8. Confirm `about:addons` → TabRelay → Permissions shows exactly: "Access browser tab used" (activeTab), "Input data to the clipboard"-style storage note, and no host access line.

## Deviations from the spec (with rationale)

- Q1–Q4 resolutions above override the spec's tentative "open questions" framing — they are settled facts as of 2026-07-03, not assumptions to re-litigate.
- The `tabs` permission named as "recommended, droppable" in the spec's permission table is **dropped entirely** (not shipped as an optional/toggleable extra), since Q3 confirmed `sharingState` needs no permission at all — there is nothing left for a `tabs`-permission toggle to unlock beyond tab titles, which the MVP explicitly does without (per Q3's accepted tradeoff). The spec's mention of an options-page "toggle the tabs permission" is therefore omitted from `options/`.
- `strict_min_version` is `112.0`, not left unset/lower, because the extension unconditionally depends on ES-module background scripts (see above) — this is a correctness fix, not a scope change.

## Open items for the checker

- `npx web-ext lint --source-dir extension` currently reports 2 warnings (`INCOMPATIBLE_API` for `commands.openShortcutSettings`, feature-detected/degraded) and 1 notice (`MISSING_DATA_COLLECTION_PERMISSIONS` — the manifest key is still schema-reserved for future use; adding it today is itself a linter error, so it is intentionally left out until Firefox actually allows it). Both are justified above rather than fixed.
- All acceptance checks are `verify_method: manual` in `change.json`; this maker build only self-verifies via `npm test` + `npm run lint`. A human (or the ESL checker) should run the manual smoke test above in a real Firefox profile before promoting this change past `in_progress`.
