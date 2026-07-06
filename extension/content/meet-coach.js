// content/meet-coach.js — the declared picker-coaching content script
// (Track 3, v3). Runs on the EXISTING `https://meet.google.com/*` host
// permission (AC-321: no new permission introduced) via manifest.json's
// `content_scripts` entry.
//
// SELF-CONTAINED BY CONTRACT (same discipline as lib/meet-present.js's
// injected function, see that file's header): a declared content script is
// injected by Firefox as a plain classic script, not an ES module — top-level
// `import`/`export` here would be a hard SyntaxError in the page. This file
// therefore duplicates a small amount of detect/render logic that also has a
// canonical, unit-tested twin in `extension/lib/coach.js` (imported by
// background.js and test/coach.test.js). Keep the two in sync; this file is
// intentionally tiny so that's easy.
//
// FRAGILITY NOTE (carried from meet-present.js): this pokes Google Meet's
// live, obfuscated, localized DOM. Best-effort only — if detection or
// rendering ever silently fails, nothing here blocks the native picker or
// the rest of the present flow (R4).
//
// Never reads from or writes to the OS getDisplayMedia picker (chrome-
// privileged, untouchable) — this only ever shows an in-page hint element
// inside the Meet tab itself (AC-322).

(function tabRelayMeetCoach() {
  if (typeof document === 'undefined' || typeof browser === 'undefined') return;

  var PRESENT_LABELS = [
    'present now',
    'start presentation',
    'apresentar agora',
    'presentar ahora',
    'présenter maintenant',
    'jetzt präsentieren',
  ];
  var HINT_ELEMENT_ID = 'tabrelay-coach-hint';

  function norm(s) {
    return (typeof s === 'string' ? s : '').trim().toLowerCase();
  }

  function detectPresentIntent(doc) {
    var candidates = Array.prototype.slice.call(doc.querySelectorAll('button, [role="button"]'));
    for (var i = 0; i < candidates.length; i += 1) {
      var el = candidates[i];
      var aria = el.getAttribute ? norm(el.getAttribute('aria-label')) : '';
      var label = aria || norm(el.textContent);
      if (label === '') continue;
      for (var j = 0; j < PRESENT_LABELS.length; j += 1) {
        if (label.indexOf(PRESENT_LABELS[j]) !== -1) return true;
      }
    }
    return false;
  }

  function renderHint(doc, text) {
    // Bug fix: this observer watches document.body with
    // {childList:true, subtree:true} (see below). An unconditional
    // `hint.textContent = text` is itself a mutation even when `text` is
    // unchanged, which would re-trigger this very observer and cascade
    // forever for as long as present-intent stays detected. Only write when
    // the value is actually changing.
    var hint = doc.getElementById(HINT_ELEMENT_ID);
    if (!hint) {
      hint = doc.createElement('div');
      hint.id = HINT_ELEMENT_ID;
      doc.body.appendChild(hint);
    }
    if (hint.textContent !== text) {
      hint.textContent = text;
    }
  }

  function clearHint(doc) {
    var hint = doc.getElementById(HINT_ELEMENT_ID);
    if (hint && hint.remove) hint.remove();
  }

  var checking = false;
  function runCheck() {
    if (checking) return;
    checking = true;
    try {
      if (detectPresentIntent(document)) {
        browser.runtime
          .sendMessage({ type: 'coachHintRequest' })
          .then(function (res) {
            if (res && res.hintText) renderHint(document, res.hintText);
          })
          .catch(function () {
            // Best-effort only — never blocks the picker or present flow.
          });
      } else {
        clearHint(document);
      }
    } catch (err) {
      // Never let a DOM-drift exception here break the page.
      console.warn('TabRelay coach: best-effort detection failed', err);
    } finally {
      checking = false;
    }
  }

  // Defense in depth (same class of issue as the renderHint idempotency fix
  // above): Meet's own DOM is highly dynamic (participant tiles, captions,
  // timers) independent of anything TabRelay cares about, so the observer
  // below can fire far more often than a present-intent scan is actually
  // useful. Throttle to at most one scan per THROTTLE_MS, with a guaranteed
  // trailing call so a real change during the window is never missed.
  var THROTTLE_MS = 250;
  var lastRun = 0;
  var trailingScheduled = false;
  function checkAndReact() {
    var now = Date.now();
    var elapsed = now - lastRun;
    if (elapsed >= THROTTLE_MS) {
      lastRun = now;
      runCheck();
    } else if (!trailingScheduled) {
      trailingScheduled = true;
      setTimeout(function () {
        trailingScheduled = false;
        lastRun = Date.now();
        runCheck();
      }, THROTTLE_MS - elapsed);
    }
  }

  var observer = new MutationObserver(function () {
    checkAndReact();
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      if (document.body) observer.observe(document.body, { childList: true, subtree: true });
    });
  }

  document.addEventListener('click', checkAndReact, true);
})();
