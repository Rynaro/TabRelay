// lib/coach.js — Track 3 (v3): the pure, unit-tested core of picker coaching
// (AC-322). This module is imported by background.js (to compose the hint
// text it sends the content script) and by test/coach.test.js.
//
// IMPORTANT: this is deliberately NOT the file the manifest's
// `content_scripts` entry loads. A declared content script is injected by
// Firefox as a plain classic script — top-level `export`/`import` syntax
// would be a hard SyntaxError there (content scripts are not loaded as ES
// modules the way the background page is). `extension/content/meet-coach.js`
// is therefore a small, self-contained, no-import file (same discipline
// `lib/meet-present.js` already documents for injected functions) that
// duplicates just the detect/render logic below — kept intentionally tiny so
// the duplication is easy to keep in sync, and best-effort/never-blocking by
// design (see that file's header for the live-DOM fragility note).
//
// Never touches the OS getDisplayMedia picker (chrome-privileged,
// untouchable) — this is in-page-only coaching (AC-322).

const PRESENT_LABELS = [
  'present now',
  'start presentation',
  'apresentar agora', // pt-BR
  'presentar ahora', // es
  'présenter maintenant', // fr
  'jetzt präsentieren', // de
];

export const HINT_ELEMENT_ID = 'tabrelay-coach-hint';

function norm(s) {
  return (typeof s === 'string' ? s : '').trim().toLowerCase();
}

/**
 * Best-effort detection of Meet's own "Present now" affordance (AC-322).
 * Pure + document-only so it's unit-testable against a hand-built fake
 * `document`, same convention as `lib/meet-present.js`.
 *
 * @param {Document} doc
 * @returns {boolean}
 */
export function detectPresentIntent(doc) {
  const candidates = Array.from(doc.querySelectorAll('button, [role="button"]'));
  return candidates.some((el) => {
    const aria = el.getAttribute ? norm(el.getAttribute('aria-label')) : '';
    const label = aria || norm(el.textContent);
    return label !== '' && PRESENT_LABELS.some((phrase) => label.includes(phrase));
  });
}

/**
 * Compose the hint copy naming the SHARING-marked window (AC-322).
 *
 * Bug-fix note: this used to embed the promoted tab's captured
 * `originalTitle` into the marker text, since the marker itself was a
 * `document.title` injection we fully controlled. The window marker is now
 * `windows.create/update({titlePreface})` (see background.js) — a
 * Firefox-only WINDOW property that needs no permission and survives
 * navigation, unlike the old per-tab title injection, which depended on an
 * `activeTab` grant that a sidebar-initiated present never receives (a
 * confirmed root cause of a live-reported bug: presenting from the sidebar
 * cockpit silently failed to mark its window). Firefox composes the full
 * window title itself (marker + the page's own title, in whatever order/
 * format that Firefox version uses) — we don't control or predict that
 * composition, so the hint now names the marker PREFIX itself (guaranteed
 * present verbatim) rather than trying to reproduce the whole title.
 *
 * @returns {string}
 */
export function buildHintText() {
  return 'In the share picker, choose the window whose title starts with "\u{1F3AF} SHARING".';
}

/**
 * Render (or update) the in-page coach hint. Idempotent in two senses: a
 * second call updates the existing element instead of stacking duplicates,
 * AND (bug fix — see below) never writes `.textContent` when the value isn't
 * actually changing.
 *
 * That second point matters beyond a micro-optimization: the shipped content
 * script (`content/meet-coach.js`) drives this from a `MutationObserver`
 * watching `document.body` with `{childList:true, subtree:true}`. A plain
 * assignment to `.textContent` is itself a childList mutation regardless of
 * whether the value changed — browsers do not deduplicate "no-op" DOM
 * writes. Without this guard, `renderCoachHint` mutating the DOM would
 * re-trigger the very observer that called it, which would detect
 * present-intent again (unchanged), call this again, mutate again, and so
 * on — a self-triggering feedback loop for as long as present-intent stays
 * detected. Guarding the write breaks that loop at its source.
 *
 * Never reads from or writes to the native picker; purely a DOM element
 * inside the Meet page (AC-322).
 *
 * @param {Document} doc
 * @param {string} hintText
 * @returns {Element}
 */
export function renderCoachHint(doc, hintText) {
  let hint = doc.getElementById(HINT_ELEMENT_ID);
  if (!hint) {
    hint = doc.createElement('div');
    hint.id = HINT_ELEMENT_ID;
    doc.body.appendChild(hint);
  }
  if (hint.textContent !== hintText) {
    hint.textContent = hintText;
  }
  return hint;
}

/**
 * Remove the hint (present-intent no longer detected, or the user has
 * already picked).
 *
 * @param {Document} doc
 */
export function clearCoachHint(doc) {
  const hint = doc.getElementById(HINT_ELEMENT_ID);
  if (hint && typeof hint.remove === 'function') hint.remove();
}
