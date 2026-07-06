# Acceptance Criteria — tabrelay-meeting-redesign

### AC-201 (event-driven)
GIVEN the active tab is a promotable http(s) content tab and a meet.google.com tab is open in some window
WHEN the fast-share command or the popup primary action is invoked
THEN the content tab is adopted into a new dedicated window whose document title carries the SHARING marker prefix
VERIFY: test/background.integration.test.js "present-to-meeting promotes the content tab"

### AC-202 (event-driven)
GIVEN the active tab is a promotable content tab and a meet.google.com tab is open in some window
WHEN the promotion step of present-to-meeting completes
THEN the meeting tab's window is focused with the meeting tab active
VERIFY: test/background.integration.test.js "present-to-meeting focuses the meeting tab"

### AC-203 (event-driven)
GIVEN the active tab is itself a recognised meeting host tab
WHEN fast-share is invoked
THEN the launcher returns a guidance action without creating any window
VERIFY: test/launcher.test.js "meeting tab yields guidance, not promotion"

### AC-204 (unwanted-behavior)
GIVEN the active tab is already the hosted tab of a live promotion
WHEN fast-share is invoked again
THEN the launcher returns an already-promoted focus action instead of creating a second window
VERIFY: test/launcher.test.js "re-invoke on promoted tab never re-promotes"

### AC-205 (event-driven)
GIVEN the active tab is promotable and no meeting tab is open anywhere
WHEN fast-share is invoked
THEN the tab is still promoted into its dedicated window
VERIFY: test/background.integration.test.js "stage-only promotion without a meeting"

### AC-206 (event-driven)
GIVEN the active tab is promotable and no meeting tab is open anywhere
WHEN fast-share is invoked
THEN a stage-only notice is recorded for the popup to surface
VERIFY: test/background.integration.test.js "stage-only notice recorded"

### AC-210 (state-driven)
GIVEN a TabRelay-promoted window is actively screen-sharing
WHEN the fast-share command fires while a different promotable tab is active
THEN the launcher routes the invocation to the swap action instead of promote
VERIFY: test/launcher.test.js "live share routes fast-share to swap"

### AC-211 (event-driven)
GIVEN a TabRelay-promoted window is actively screen-sharing and a different promotable tab is active
WHEN the swap action runs
THEN the active tab is moved into the shared window as its active tab
VERIFY: test/background.integration.test.js "swap moves the new tab into the shared window"

### AC-212 (event-driven)
GIVEN a TabRelay-promoted window is actively screen-sharing and a different promotable tab is active
WHEN the swap action completes
THEN the previously hosted tab is returned to its origin window at its recorded index
VERIFY: test/background.integration.test.js "swap returns the previous tab home"

### AC-213 (unwanted-behavior)
GIVEN Firefox rejects moving a tab into the promoted window (platform fact PF-2 false)
WHEN the swap action runs
THEN the promotion bookkeeping in storage.local remains unchanged
VERIFY: test/background.integration.test.js "swap failure leaves state intact"

### AC-214 (unwanted-behavior)
GIVEN Firefox rejects moving a tab into the promoted window (platform fact PF-2 false)
WHEN the swap action runs
THEN an honest failure notice is surfaced on the action badge
VERIFY: test/background.integration.test.js "swap failure flashes honest notice"

### AC-221 (event-driven)
GIVEN a TabRelay-staged share is live
WHEN sharingState reports the screen capture ended
THEN every tab the promotion hosts or has swapped out is restored to its origin window
VERIFY: test/background.integration.test.js "share end restores all involved tabs"

### AC-222 (event-driven)
GIVEN a TabRelay-staged share attributed to a meeting tab is live
WHEN the screen capture ends
THEN the attributed meeting tab is focused
VERIFY: test/background.integration.test.js "share end returns focus to the meeting"

### AC-223 (unwanted-behavior)
GIVEN the popup Stop-presenting button was clicked on a Meet share
WHEN the injected stop click reports clicked:false
THEN the popup renders the manual-stop fallback hint
VERIFY: test/hud.test.js "stop failure shows fallback hint"

### AC-231 (state-driven)
GIVEN the extension is idle with a meeting tab open and a promotable content tab active
WHEN the popup view-model is built
THEN the model's primary action is present-to-meeting
VERIFY: test/hud.test.js "idle-with-meeting model"

### AC-232 (state-driven)
GIVEN the extension is idle with no meeting tab open
WHEN the popup view-model is built
THEN the model's primary action is stage-only promotion
VERIFY: test/hud.test.js "idle-no-meeting model"

### AC-233 (state-driven)
GIVEN the popup is opened while the active tab is a meeting host tab
WHEN the popup view-model is built
THEN the model is the guidance state with no promote action
VERIFY: test/hud.test.js "meeting-tab guidance model"

### AC-234 (state-driven)
GIVEN a TabRelay-staged share is live
WHEN the popup view-model is built
THEN the model is the cockpit state listing stop, swap, go-to-meeting, restore affordances
VERIFY: test/hud.test.js "live cockpit model"

### AC-235 (ubiquitous)
GIVEN any build of the extension
WHEN the manifest is inspected
THEN the permission set is exactly activeTab, storage, scripting plus the single host permission https://meet.google.com/*
VERIFY: test/manifest.test.js "permission surface is frozen"

### AC-241 (event-driven)
GIVEN legacy storage.local still contains an origins key
WHEN the background event page wakes and reconciles
THEN the origins key is removed from storage.local
VERIFY: test/background.integration.test.js "wake migration drops legacy origins"

### AC-242 (ubiquitous)
GIVEN any build of the extension
WHEN the extension source tree is searched for shape-memory references
THEN no file imports lib/shape.js
VERIFY: grep -rq "lib/shape" extension/ exits non-zero

### AC-251 (optional-feature)
GIVEN a live meet.google.com call in Firefox with the extension loaded via about:debugging
WHEN the operator runs the README smoke checklist
THEN every platform-fact item PF-1 through PF-4 is checked off with its observed result
VERIFY: README.md smoke checklist section updated with dated results
