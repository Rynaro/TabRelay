# TabRelay

**TabRelay v3 — Presenter Cockpit, Share Deck, Picker Coaching & Remote Control.** A
small, local-only Firefox MV3 WebExtension that makes a Meet call on Firefox measurably
faster and calmer than stock Firefox alone, and reaches past Chrome+Meet in places only a
Firefox-specific extension can (live share-swap and a persistent cockpit driven by
Firefox-only signals Chrome extensions don't have; a one-shot confidence snapshot; a
multi-tab share deck). v3 builds directly on the shipped v2 core (promote/present/swap/
restore, 22/22 v2 ACs, still green) — nothing in v2's frozen behaviour was renegotiated.

One context-aware action — the toolbar's primary button, or one keyboard shortcut —
always does the right next thing:

- **On a content tab, a meeting is open** → **present this tab**: it's staged into its
  own 🎯-titled window, you're delivered straight to the meeting tab one click from
  "Present now" → pick the 🎯 window, and the **persistent cockpit sidebar** opens in that
  same meeting window (the same click that presents also opens the cockpit).
- **On a content tab, no meeting open yet** → **stage it**: same clean window, same
  cockpit-opening gesture, ready for whenever you join a call.
- **On the meeting tab itself** → guidance, never promotion. You present *into* a
  meeting, not the meeting tab.
- **A share is already live** → the same action becomes **swap**: the tab you're on now
  moves into the already-shared window; the tab it replaces glides back home. The cockpit
  also lets you register several tabs into an ordered **share deck** and cycle through
  them with **deck-next**/**deck-prev** (or the cockpit's Next/Previous buttons) — cycling
  rides the exact same swap mechanics.
- **In Meet's own picker flow** → an in-page coach names the 🎯-marked window the moment
  you click "Present now", and the cockpit shows a one-shot **confidence snapshot** taken
  at the instant you staged the tab, so you can double-check you promoted the right thing
  before you even open the native picker.
- **During the call** → the cockpit's remote-control row can reload/back/forward/zoom the
  shared tab for free; an optional, default-off **Enhanced Control** grant additionally
  unlocks scroll/media-toggle/laser-pointer and a live-refreshing thumbnail — one
  consolidated, revocable permission, requested from a cockpit button, never pre-granted.
- **The share ends** (Meet's own control, the cockpit's Stop button, or the window just
  closing) → every tab the promotion (and the deck) ever touched is restored to its
  origin, and focus lands back in the call.

TabRelay is **not** a meeting tool: no recording, no chat, no layout manager, no cloud,
no account, no telemetry, no network calls anywhere in the code. Firefox-first only.

## Why this exists (and what it can't do)

Firefox has no per-tab screen capture and no "Chrome Tab" pane in the native share
picker — `getDisplayMedia()` only offers windows and screens, and no WebExtension can
add surfaces, previews, or pre-selection to that chrome-privileged UI. That gap is not
fixable at the extension layer, and v3 does not attempt to (the in-page coach never
touches the OS picker — it only ever renders a hint element inside the Meet page itself).
TabRelay instead stages the environment (promote the tab you want into its own
unmistakable window), confirms your choice with an honest confidence signal, and uses
capabilities Chrome doesn't expose at all — `tabs.Tab.sharingState`, `sidebarAction`,
`tabs.captureTab` under `activeTab` — to drive the cockpit, continuity, live swap, deck,
coaching, and remote control off real, in-browser signals rather than guesswork.

## Permissions (three install-time + one host + one optional — frozen)

| Permission | Why TabRelay needs it | What it does NOT grant |
|---|---|---|
| `activeTab` | Lets the launcher read the active tab's URL, run the one-shot `document.title` 🎯-prefix injection, and take the one-shot promote-time confidence snapshot (`tabs.captureTab`) — all scoped to the tab the user just acted on. | No standing access to any page; nothing beyond the tab the toolbar/keyboard command just touched; no *live* capture (see "Platform facts" below). |
| `storage` | Persists `promotions`, `deck`, `snapshot`, and small session/settings/capability keys in `storage.local`, since MV3 event pages can be unloaded at any time. | Nothing syncs; nothing leaves the device; `storage.sync` is never used. |
| `scripting` | Runs the one-shot title-prefix/-restore script against promoted/swapped tabs, the one-shot Stop-presenting click on a Meet tab, and (only once Enhanced Control is granted) the opt-in scroll/media-toggle/laser scripts against the hosted tab. | No persistent content script beyond the declared meet-coach one below; no ability to run on arbitrary pages without either `activeTab` or the Enhanced Control grant. |
| `host_permissions: https://meet.google.com/*` | Makes a Meet tab's `url`/`lastAccessed` visible so TabRelay can find and pick "the meeting tab", authorises the one-shot Stop-presenting injection, and is the *same* origin the declared `content_scripts` picker-coach entry runs on (AC-321 — no new permission for coaching). | No access to any non-Meet origin. |
| `optional_permissions: <all_urls>` ("Enhanced Control") | **Default OFF.** Runtime-requested from a cockpit button, with honest copy shown first. Once granted: unlocks scroll/media-toggle/laser (via `scripting`, scoped to the hosted tab only) and a live-refreshing confidence thumbnail (via `tabs.captureTab`). Revocable any time from Options; revoking immediately re-locks everything it unlocked. | Never requested at install; never silently re-requested; one consolidated grant, not one per feature. |

**The install-time set is mechanically frozen** — `test/manifest.test.js` asserts the
manifest carries *exactly* `activeTab`, `storage`, `scripting`, and the single host
permission above (AC-341), that `optional_permissions` is exactly `["<all_urls>"]` and
nothing pre-grants it (AC-342), and that the command set stays within the suggested-key
ceiling with no collisions (AC-343). No track in this build added, removed, or broadened
the *install-time* surface.

## Platform facts pending live verification (read this before touching S2/S4/S5)

Five assumptions gate design branches in this build and **could not be live-smoked**
(no real Firefox + real Meet call available in this headless session):

- **PF-2** (carried from v2) — `tabs.move()` can move a tab into a window created via
  `windows.create({tabId, type:"popup"})`.
- **PF-3** (carried from v2) — a Gecko *window* capture continues to show whatever is
  currently the *active* tab of that captured window. This is the entire premise of both
  v2's swap **and** v3's deck cycling (Track 4) having any value.
- **PF-5** — `tabs.captureTab(activeTabId)` succeeds under the `activeTab` grant at the
  present/stage gesture, before the tab is adopted into the stripped window.
- **PF-6** — `sidebarAction.open()` works when called from the popup's Present/Stage
  click handler, and the panel persists across tab switches / survives blur for the rest
  of the call.
- **PF-7** — a `type:"popup"` promoted window cannot host a sidebar (this is *assumed
  true* and drives the design — the cockpit always opens in the normal meeting/origin
  window, never the promoted one; a live smoke should simply confirm this rather than
  discover it's false).

**Confirmed live (2026-07-06, real Firefox + real Meet call):**

- **New platform fact (previously undocumented):** `tabs.Tab.sharingState.screen` lands on
  the tab that *calls* `getDisplayMedia()` — the Meet tab — never on the passively
  captured/hosted content tab. This broke every liveness guard that keyed on the hosted
  tab's id and is now codified in `extension/lib/liveShare.js`, the single source of
  truth for share-liveness attribution (see `test/liveShare.test.js`'s consistency
  matrix). Adjacent to, but distinct from, PF-3.
- **PF-6 confirmed:** the sidebar opens from the popup's Present/Stage gesture and
  persists across tab switches for the duration of the call (the cockpit was used
  throughout a live share).
- Present-to-meeting, sidebar-present target selection, remote-control base tier
  (reload/back/forward/zoom), and stop-presenting were all verified working live in the
  same session. PF-2, PF-3, and PF-5 remain formally pending below.

**What the code does about each, today:**

- **PF-2** has a live runtime fallback, coded and unit-tested (see
  `test/background.integration.test.js`, "swap failure leaves state intact" / "swap
  failure flashes honest notice" / the R1/PF-2 fallback tests, and the same mechanics
  reused verbatim by deck cycling — "deck cycle failure leaves deck intact"): if
  `tabs.move` throws, nothing is silently pretended — storage stays untouched, the badge
  flashes an honest failure, and `capabilities.swapIntoPopupWindow=false` teaches every
  *future* promotion to request a `type:"normal"` window directly.
- **PF-3** has no code-level mitigation, because it can't — it's a Gecko rendering fact.
  `swapShare` (one function, `extension/background.js`) is the *only* place both v2's
  swap and v3's deck cycling (`deckCycle`, which calls `swapShare` directly) live — the
  documented fallback (R2/AC-315) is "stage next + guidance to re-pick," which only means
  changing what happens inside that one function. A `capabilities.windowCaptureFollowsActiveTab`
  flag (default true) already exists; when false, `deckCycle` refuses to cycle at all
  (rather than risk silently showing viewers the wrong tab) and `lib/hud.js` surfaces the
  degradation notice in the deck strip (AC-315) — the flag and the notice plumbing are the
  "cheap to flip" mechanism; nothing about how it gets set to `false` requires code
  changes once a live smoke actually disproves PF-3.
- **PF-5** has an explicit, tested fallback (AC-325): if `tabs.captureTab` throws or
  returns nothing, the confidence card falls back to title + favicon — read from the same
  tab object, under the same grant — and never renders a fake thumbnail.
- **PF-6** has an explicit, tested fallback (AC-307): if `sidebarAction.open()` throws,
  `cockpitNudge` is recorded and a badge nudge appears; the popup itself gains an "Open
  cockpit" button so the user can retry manually. The cockpit becomes popup-only for that
  session rather than silently failing to appear.
- **PF-7** requires no fallback (it drives the design, not a fallback path) — but a live
  smoke should still confirm a promoted popup-type window genuinely can't host a sidebar,
  since `openCockpitSidebar` is only ever called with the *meeting/origin* window's id
  (never the promoted one) specifically because PF-7 is assumed true.

**tabrelay-preshare-picker (new): PF-P1.** `tabs.captureTab(bgTabId)` snapshots an
*arbitrary background* candidate tab under `<all_urls>` (Enhanced Control), and the same
grant un-redacts `title`/`favIconUrl` for background tabs so the picker can show real
names/favicons instead of the honest generated label. Documented-true (research B5 / MDN
`tabs.captureTab`) but **could not be live-smoked in this session** — same headless
limitation as PF-2/3/5/6/7 above. If false: the picker simply shows favicon+title with no
thumbnail for that tab, and still-redacted tabs keep the honest generated label
(AC-376) — no code change needed, since `refreshPickerThumbnails` already treats a
`captureTab` failure as "no thumbnail this tick," never a fake image (mirrors PF-5's own
fallback). Smoke-confirm below (AC-395).

**Status: PENDING operator verification.** The dated checklist below records PF-2,
PF-3, PF-5, PF-6, PF-7, and (new) PF-P1 as unchecked until someone runs this against a
real Firefox + a real Meet call. Do not treat Tracks S1/S2/S4, or the pre-share picker,
as *verified* (only as *implemented-to-spec*) until they are.

## State shape (`storage.local`)

```json
{
  "promotions": {
    "<windowId>": {
      "hostedTabId": 12,
      "originWindowId": 3,
      "originIndex": 1,
      "originalTitle": "My Deck",
      "swappedOut": [
        { "tabId": 7, "originWindowId": 2, "originIndex": 0, "originalTitle": "Notes" }
      ]
    }
  },
  "presentSession": { "hostedWindowId": 500, "meetingTabId": 12, "ts": 1735900000000 },
  "lastNotice": { "reason": "…", "ts": 1735900000000 },
  "settings": { "autoReturnToMeeting": true },
  "capabilities": { "swapIntoPopupWindow": true, "windowCaptureFollowsActiveTab": true },
  "cockpitNudge": false,
  "deck": { "entries": [ { "tabId": 12, "title": "My Deck", "favIconUrl": null, "originWindowId": 3, "originIndex": 1 } ], "hostedIndex": 0 },
  "snapshot": { "dataUrl": "data:image/jpeg;base64,…", "title": "My Deck", "favIconUrl": null, "ts": 1735900000000 },
  "enhancedControl": false
}
```

- `promotions` — unchanged from v2 (see the module docs in `extension/lib/promotions.js`).
- `presentSession` / `settings` / `capabilities.swapIntoPopupWindow` — unchanged from v2.
- `capabilities.windowCaptureFollowsActiveTab` — the PF-3 fact, same "cheap to flip" shape
  as `swapIntoPopupWindow`.
- `cockpitNudge` — AC-307's PF-6-false fallback flag.
- `deck` — Track 2's ordered share deck (`extension/lib/deck.js`); `hostedIndex` points at
  whichever entry is currently the live, hosted tab. `null` until the first tab is added.
- `snapshot` — Track 3's one-shot, promote-time confidence capture; `null` until the first
  promotion in a session.
- `enhancedControl` — mirrors whether the optional `<all_urls>` grant is currently held;
  kept in sync by `permissions.onAdded`/`onRemoved` listeners (never assumed).
- **No `origins` key** (v1's per-origin share-shape memory, retired in v2 — still true; a
  wake migration drops a leftover key from a v1 install).

## Layout

```
extension/
  manifest.json          MV3 manifest — permissions/optional_permissions, background,
                          action, sidebar_action, content_scripts, commands, options_ui
  background.js           thin browser.* wiring (imports extension/lib/*) — the orchestrator:
                           presentToMeeting, swapShare, deckCycle, runRemoteAction,
                           refreshLiveThumbnail, buildCoachHint, share-end continuity
  lib/                    pure, unit-tested decision logic (no browser.* calls)
    origin.js               hostname derivation
    promotability.js        "can this tab be promoted?" rules
    meeting.js               known meeting hosts + pickMeetingTab(candidates)
    launcher.js              the decision table: present / swap / guidance / focus-existing / stage-only
    promotions.js            promotion-map bookkeeping, live-share lookup, swap/restore helpers
    meet-present.js          the honest Stop-presenting injection (Meet only)
    sharing.js               sharingState predicates/formatting
    state.js                 storage.local default shape + merge helper
    hud.js                   pure view-model for BOTH the popup and the sidebar (surface argument)
    deck.js                  Track 2: ordered share-deck ops (add/next/prev/reconcile)
    remote.js                Track 4: remote-control tier decisions + the Enhanced-Control capture gate
    coach.js                 Track 3: the canonical, tested twin of the shipped picker-coach logic
    picker.js                tabrelay-preshare-picker: candidate-list construction, honest
                             redaction labels, and the background thumbnail throttle contract
  content/
    meet-coach.js            declared content script (existing meet.google.com host, AC-321) — a
                             small, self-contained classic script (no imports — see its header)
  popup/                  the transient quick-launcher popup — popup.html/js/css
  sidebar/                the persistent live cockpit — sidebar.html/js/css (NEW, v3)
  options/                remap shortcuts, auto-return toggle, Enhanced Control status/revoke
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

- `extension/lib/*.js` is pure (no `browser.*` calls) and exhaustively unit-tested —
  hostname derivation, promotability rules, meeting-host detection + `pickMeetingTab`,
  the full launch decision table, promotion/swap/restore bookkeeping, sharingState
  predicates, the share deck (`lib/deck.js`), the remote-control tier decisions +
  Enhanced-Control capture gate (`lib/remote.js`), the picker-coach detect/render/hint
  logic (`lib/coach.js`), the shared popup+sidebar view-model (`lib/hud.js`), the
  pre-share picker's candidate-list/redaction-label/thumbnail-throttle contracts
  (`lib/picker.js`), and the default storage shape.
- `test/background.integration.test.js` exercises `background.js` itself against a
  hand-rolled `browser.*` mock (extended for v3 with `sidebarAction.open`,
  `tabs.captureTab`, `tabs.reload/goBack/goForward/getZoom/setZoom`, and
  `permissions.request/contains/onAdded/onRemoved`) for every end-to-end flow: present-
  to-meeting (+ the same-gesture sidebar open, AC-303/306), stage-only, meeting-host
  guidance, live share-swap (success and the PF-2 failure branch), deck-next/deck-prev
  cycling (success and failure), share-end multi-restore + return-to-meeting, the
  PF-6-false cockpit-nudge fallback, the promote-time confidence snapshot (success and
  PF-5-false fallback), the coach hint composition, base and Enhanced-Control remote
  actions, the Enhanced Control grant/revoke lifecycle, the legacy-`origins` migration,
  orphan/deck reconciliation, the honest Stop-presenting injection, and (new,
  tabrelay-preshare-picker) the explicit `presentTab` pick routing (present/stage/swap,
  the rejected-lookup and stale-exclusion notices, and no gestureless sidebar open) plus
  the `refreshPickerThumbnails` Enhanced-Control gate and throttle wiring.
- `test/manifest.test.js` mechanically freezes the install-time permission surface and
  checks the new `sidebar_action`/`content_scripts`/`optional_permissions`/`commands` keys,
  including that the pre-share picker added neither (AC-366).
- Everything else (the real native share picker, real window/capture chrome, real
  sidebar persistence, real `tabs.captureTab` image data, real Firefox
  commands/shortcuts/permission-prompt UI, and — critically — the platform facts
  above) is out of scope for automated testing. See the smoke checklist below.

## Manual smoke checklist — PF-2/PF-3/PF-5/PF-6/PF-7/PF-P1 + the story flows

**Status as of 2026-07-06: PENDING operator verification.** This maker build only
self-verifies via `npm test` (261 passing) + `npx web-ext lint --source-dir extension`
(0 errors — see "Open items for the checker" for the justified warnings/notice) +
`npx web-ext build` (clean). No real Firefox instance with a real Google Meet call was
available in this session, so every row below is unchecked. **Run this against a real
`about:debugging` temporary install and a real Meet call before treating S1 (sidebar),
S2 (coaching/snapshot), S4 (deck), or the pre-share picker as verified**, and update this
section in place with the dated, observed result of each row (check the box, note what
actually happened, keep the date). **Do not fabricate an observed result** — leave a row
unchecked, with no invented date/observation, until someone actually runs it.

Run PF-2, PF-3, PF-5, PF-6, and PF-7 **first** — S4 (deck) is gated by PF-2/PF-3, and S1's
core value proposition (a *persistent* cockpit) is gated by PF-6/PF-7. PF-P1 gates the
pre-share picker's thumbnails/rich-metadata specifically (AC-395) — the picker's *list*
itself works with no live verification at all (it degrades honestly either way).

### Platform facts (v2, carried)

- [ ] **PF-1** — `windows.create({tabId, type:"popup", focused:false})` reliably leaves
      focus where it was. *(TabRelay never relies on it — every promotion explicitly
      refocuses afterwards instead. Confirm this workaround is unnecessary-but-harmless.)*
- [ ] **PF-2** — `tabs.move()` succeeds moving a second tab into an already-adopted
      `type:"popup"` window. Steps: present a tab to a meeting, let the native picker
      capture the 🎯 window, then trigger the shortcut (or the cockpit's Swap button) on a
      different tab. Observed result: _____________________________________________
- [ ] **PF-3** — with a Window capture of the 🎯 window active, switching the active tab
      inside that window (via swap or deck-next/prev) changes what viewers see, live,
      without re-picking. Observed result: _____________________________________________
- [ ] **PF-4** — the keyboard shortcut invocation itself counts as user interaction
      granting `activeTab` (title-prefix injection works on the shortcut path too, not
      just the popup-button path). Observed result: _____________________________

### Platform facts (v3, new)

- [ ] **PF-5** — `tabs.captureTab(activeTabId)` succeeds at the present/stage gesture,
      before the tab is adopted into the promoted window, and returns a real image data
      URL. Steps: Fast Share a normal content tab, immediately inspect the cockpit's
      confidence card. Observed result: _____________________________________________
- [ ] **PF-6** — `sidebarAction.open()` succeeds when called from the popup's
      Present/Stage click, and the panel persists when you switch tabs/windows or the
      popup itself closes. Steps: click Present/Stage, switch to an unrelated tab, confirm
      the sidebar is still open and current. Observed result: ___________________________
- [ ] **PF-7** — a promoted `type:"popup"` window cannot host a `sidebarAction` panel (no
      sidebar toggle/affordance available while that window is focused). Observed result:
      _____________________________________________

### Platform facts (tabrelay-preshare-picker, new)

- [ ] **PF-P1** (AC-395) — with Enhanced Control granted, `tabs.captureTab(bgTabId)`
      succeeds for an arbitrary *background* candidate tab in the sidebar's picker list
      (not just the hosted/active tab), and the same grant un-redacts that tab's
      `title`/`favIconUrl` in the picker row. Steps: open the sidebar with several tabs
      open across two or more windows, turn on Enhanced Control, wait a few seconds, and
      confirm background rows show a real title/favicon and (shortly after) a thumbnail —
      OR, if `captureTab` fails for a background tab specifically, confirm the row simply
      shows favicon+title with no thumbnail (the honest degraded fallback), never a broken
      image or a fake one. Observed result: _____________________________________________

### Story flows

- [ ] **S1 presenter sidebar cockpit** — Present/Stage opens the sidebar in the *meeting*
      window (never the promoted popup-type window); the cockpit shows live status, Stop,
      Swap, Restore, deck strip, and remote-control row; closing the sidebar and clicking
      Present/Stage again on the same live share does *not* create a duplicate; if the
      sidebar fails to open, the popup's "Open cockpit" nudge button appears and retries.
- [ ] **S2 picker coaching + confidence snapshot** — clicking Meet's own "Present now"
      shows the in-page coach hint naming the 🎯-marked window; the cockpit's confidence
      card shows the promote-time snapshot labelled "staged at share start" (never "live");
      break `tabs.captureTab` (or note if it's simply unavailable) and confirm the card
      falls back to title+favicon, never a fake image.
- [ ] **S3 presenter continuity** — unchanged from v2: stop the share (Meet's own control,
      the cockpit's Stop button, then separately just closing the 🎯 window) and confirm
      every touched tab (including any deck entries) restores and focus lands back in the
      meeting tab each time.
- [ ] **S4 share deck** — register 2–3 tabs into the deck from the cockpit; deck-next and
      deck-prev (both the keyboard shortcuts and the cockpit buttons) visibly cycle which
      tab is shared, viewers' picture changes live, and every previously-hosted tab ends
      up back home when the share ends.
- [ ] **S5 remote control** — with a live share: reload/back/forward/zoom on the shared
      tab work with no permission prompt; the opt-in row shows locked scroll/media/laser
      controls with honest copy; click "Turn on Enhanced Control", confirm Firefox's own
      permission prompt appears (for `<all_urls>`) and, once granted, scroll/media/laser
      work and the confidence thumbnail starts refreshing live; revoke from Options and
      confirm the controls immediately re-lock and no further capture happens.
- [ ] **S6 pre-share tab picker (tabrelay-preshare-picker)** — the sidebar shows a
      browsable list of candidate tabs (not just one auto-picked tab), most-recently-used
      first, with the meeting tab / already-promoted tab / pinned tabs / TabRelay's own
      cockpit tab never listed; clicking a row presents/stages/swaps that EXACT tab
      (confirm a mid-live-share pick swaps rather than opening a second 🎯 window);
      without Enhanced Control, redacted rows show the honest generated label and an
      upsell appears when at least one row is redacted; clicking the upsell triggers the
      same Enhanced Control permission prompt as the remote-control row's own unlock
      button; closing a candidate tab between rendering the list and clicking it shows the
      "no longer available" notice instead of promoting something unexpected.

### Picker keyboard-accessibility smoke (tabrelay-preshare-picker, AC-394)

- [ ] **Arrow-key row navigation** — with the sidebar picker focused, ArrowDown/ArrowUp
      move focus one row at a time without wrapping past the first/last row; Home/End jump
      to the first/last row. Observed result: _____________________________________________
- [ ] **Enter/Space activates the focused row** — pressing Enter or Space on a focused row
      presents/stages/swaps that tab, identically to clicking it. Observed result:
      _____________________________________________
- [ ] **A visible focus ring is present** — the currently-focused row has a clearly visible
      outline distinct from hover/default styling, at every step of keyboard navigation.
      Observed result: _____________________________________________
- [ ] **Reduced-motion is honored** — with the OS/Firefox "prefers-reduced-motion" setting
      enabled, the picker row hover/focus transition is disabled (no animated transition),
      matching the same convention already used for the live-status dot. Observed result:
      _____________________________________________

## Honest-stop limitation (carried from v1/v2)

TabRelay never wraps `getDisplayMedia` and never holds a MediaStreamTrack handle, so it
cannot end a capture directly. It ends it *indirectly* on **Google Meet only**: the
cockpit's Stop button injects a one-shot click of Meet's own stop control
(`extension/lib/meet-present.js#stopPresentingInPage`). This pokes Meet's live,
localized, obfuscated DOM, so it fails *honestly* — if it can't find the control it
returns `{clicked:false}` and the popup/sidebar show the manual-stop fallback hint instead
of silently doing nothing. On any non-Meet site there is still no in-extension stop.

Title restoration after demotion/restore has the same shape of limitation: it's
attempted best-effort via `scripting.executeScript`, but `activeTab` typically will not
have survived the earlier tab move, so it may silently no-op. Most single-page apps
re-title themselves anyway.

## Privacy stance

- **No network requests anywhere in this codebase.** Grep-able fact: there is no
  `fetch`, `XMLHttpRequest`, or `navigator.sendBeacon` call anywhere under `extension/`.
- **Install-time access is exactly `activeTab`/`storage`/`scripting` + one host
  permission — `https://meet.google.com/*`.** No telemetry, analytics, or third-party
  libraries.
- **The one optional permission (`<all_urls>`, "Enhanced Control") is off by default,
  requested at runtime from a cockpit button with honest copy, and revocable any time**
  from Options — revoking immediately stops all capture/scripting it unlocked (AC-335).
  It is never requested silently, never pre-granted, and never split into multiple
  smaller asks that would re-prompt more often (see "Deviations" below for why `<all_urls>`
  specifically, not a per-origin ask).
- **Everything lives in `storage.local`** (see "State shape" above) — never page content
  beyond a bounded snapshot data-URL captured under an explicit grant, favicon/title
  strings, or identifiers.
- **User-clearable.** Uninstalling the extension removes everything (`storage.local` is
  extension-scoped, and any optional permission grant is revoked automatically on
  uninstall by Firefox itself).

## Deviations from the plan (with rationale)

- **v1's per-origin share-shape memory is retired, not iterated on** (carried from v2,
  AC-241/242) — see the module's own removal history; still true in v3.
- **PF-2/PF-3/PF-5/PF-6/PF-7 could not be live-verified in this session** (see the
  dedicated section above) — every track is implemented to the plan's primary branch with
  a documented, unit-tested fallback (or, for PF-7, a design that assumes it and needs no
  fallback). The smoke checklist above is marked PENDING rather than fabricating a result.
- **The declared content script (`content/meet-coach.js`) intentionally duplicates a small
  amount of logic that also has a canonical, unit-tested twin in `lib/coach.js`.** A
  content script is injected by Firefox as a plain classic script, not an ES module —
  shipping the file with top-level `export`/`import` (as `lib/coach.js` uses for
  testability) would be a hard `SyntaxError` the moment Firefox tried to load it on
  `meet.google.com`. This mirrors `lib/meet-present.js`'s pre-existing "self-contained,
  no imports" contract for injected functions, extended to a declared content script. The
  duplicated surface is deliberately kept tiny (detect a "Present now" affordance, render/
  clear a hint element) to keep the two easy to keep in sync.
- **`tabs.captureTab` cannot power a live-refreshing thumbnail on the frozen surface** —
  stated plainly rather than hidden: it needs either `<all_urls>` or an `activeTab` grant
  on that specific tab at call time, and by cockpit-open time neither holds (the tab has
  already been adopted into the promoted window, and opening the cockpit is not itself a
  gesture on that tab). The one-shot promote-time snapshot works precisely because it runs
  synchronously, still under `activeTab`, in the exact same handler that already does the
  title-prefix injection — before `windows.create` ever runs. Live refresh is offered only
  once Enhanced Control supplies the `<all_urls>` a continuous `captureTab` needs.
- **Enhanced Control is one consolidated `<all_urls>` grant, not a per-feature or
  per-origin ask.** A scoped `permissions.request({origins:[hostedOrigin]})` was
  considered and rejected: the share deck routinely hosts different-origin tabs, so a
  per-origin optional permission would re-prompt on every new origin cycled into the
  share — training users to click through permission dialogs, which is a worse privacy
  outcome than one clearly-explained, revocable, broad grant requested once.
- **`swappedOut` restores are intentionally redundant** (carried from v2) — belt-and-
  suspenders, not a correctness requirement; still true with deck cycling reusing the same
  path.
- **`strict_min_version` stays `112.0`** (unchanged) — the extension unconditionally
  depends on ES-module background scripts (event pages), a correctness floor, not a scope
  change. `sidebar_action`/`content_scripts`/`optional_permissions` are all supported at
  112.0; only `commands.openShortcutSettings` (137+, feature-detected) needs a newer
  Firefox, and only for that one convenience button.
- **tabrelay-preshare-picker: no `tabs` permission was added** for the new browsable
  candidate list — it degrades honestly instead (redacted rows show a generated
  `"Tab — Window N · last used Xm ago"` label from the always-readable
  `id`/`windowId`/`lastAccessed` fields, plus a one-tap Enhanced Control upsell), per D1's
  frozen three-permissions-one-host install surface. PF-P1 (above) is the live-unverified
  fact this tradeoff rests on.
- **The sidebar picker's view-model (`lib/hud.js#model.picker`) deliberately omits
  `favIconUrl`, carrying only `{tabId, label, redacted, isDefault}` per row.** The
  favicon (when present) is read directly by `sidebar/sidebar.js` from the richer
  candidate list it already computed via `lib/picker.js#buildCandidateList` — the exact
  same "outside the compared model" pattern `view.presentTarget` already used before this
  feature. This keeps `hudModelsEqual`'s model-equality guarantee (AC-393) airtight without
  needing a special case: only genuinely-changing, per-row *text* lives in the compared
  model; anything else (favicon URLs, thumbnails) is painted outside it.
- **`pickSidebarPresentTarget` gained an own-extension-page exclusion it never had
  before** (AC-377), as a direct consequence of extracting one shared eligibility
  predicate (`lib/launcher.js#isEligibleCandidate`) for both the existing auto-pick and
  the new candidate list — a deliberate behavior change, not an accidental one, pinned by
  its own `test/launcher.test.js` fixture.
- **Promote-time snapshot reuse in the picker was considered and withdrawn** (the plan's
  AC-386, at critique) — `captureSnapshot` stores `{dataUrl, title, favIconUrl, ts}` with
  no source-tab id, and the tab a snapshot depicts is always the *hosted* tab, which the
  picker excludes from its own candidates (AC-373) — so the criterion could essentially
  never fire. Deferred to a future layer if snapshots ever record their source tab id.

## Open items for the checker

- `npx web-ext lint --source-dir extension` reports 0 errors, 3 warnings, 1 notice:
  - `INCOMPATIBLE_API` ×2 for `commands.openShortcutSettings` (feature-detected/degraded
    in `options/options.js`, carried from v2) — justified, not fixed.
  - `ANDROID_INCOMPATIBLE_API` for `permissions.request` in `sidebar/sidebar.js` — Firefox
    for Android has no `sidebarAction` surface at all, so a cockpit-centric build is not
    meaningfully Android-targetable regardless of this one API; not fixed, since the
    sidebar (not this one call) is the actual Android gap, and there is no scope in this
    plan for an Android-specific degraded experience.
  - `MISSING_DATA_COLLECTION_PERMISSIONS` notice — the manifest key is schema-reserved for
    future use; adding it today is itself flagged, so it's intentionally left out until
    Firefox actually requires it (carried from v2).
- The PF-2/PF-3/PF-5/PF-6/PF-7/PF-P1 + story-flow + picker-accessibility checklists above
  are **PENDING** (AC-394/395 explicitly, same class as the carried PF checklist) — a
  human (or the ESL checker) must run them in a real Firefox profile against a real Meet
  call before this build, and specifically Tracks S1/S2/S4 and the pre-share picker, are
  treated as verified rather than implemented-to-spec.
