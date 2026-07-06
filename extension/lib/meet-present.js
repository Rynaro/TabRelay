// lib/meet-present.js — the Meet content-injection surface (Stage 2).
//
// `stopPresentingInPage` is injected into a meet.google.com tab via
// `browser.scripting.executeScript({ func })`. It therefore runs in the PAGE,
// not the extension: it MUST be fully self-contained and reference nothing
// outside its own body (no imports, no module-scope constants) — everything it
// needs is declared inline, or Firefox's serializer would strip it and the
// injected copy would throw a ReferenceError in the page.
//
// It is exported (and unit-tested against a fake `document`) rather than
// written inline in background.js so the exact function that gets injected is
// the exact function under test — no stringified-copy drift.
//
// FRAGILITY NOTE: this pokes Google Meet's live DOM, which uses obfuscated,
// localized labels that Google changes without notice. Matching is therefore
// best-effort and deliberately easy to extend (add locales to STOP_LABELS).
// It must be verified against a real Meet call — see the README smoke test —
// and it fails *honestly*: if it can't find the control it returns
// `{ clicked: false, reason }` so the popup can fall back to "use Meet's own
// Stop-presenting bar" instead of silently pretending it worked.

/**
 * Find and click Google Meet's own "Stop presenting" control. Runs in the
 * page (injected). Self-contained by contract — see file header.
 *
 * @returns {{clicked: boolean, reason?: string}}
 */
export function stopPresentingInPage() {
  // Accessible-name phrases for Meet's stop-presenting control across a few
  // common locales. Case-insensitive, substring match. Extend freely.
  const STOP_LABELS = [
    'stop presenting',
    'stop sharing',
    'deixar de apresentar', // pt-BR
    'dejar de presentar', // es
    'arrêter de présenter', // fr
    'präsentation beenden', // de
    'presentazione interrotta', // it
    '停止演示', // zh
  ];

  const norm = (s) => (typeof s === 'string' ? s : '').trim().toLowerCase();

  const candidates = Array.from(document.querySelectorAll('button, [role="button"]'));
  const target = candidates.find((el) => {
    const aria = el.getAttribute ? norm(el.getAttribute('aria-label')) : '';
    const label = aria || norm(el.textContent);
    return label !== '' && STOP_LABELS.some((phrase) => label.includes(phrase));
  });

  if (!target) {
    return { clicked: false, reason: 'stop-control-not-found' };
  }

  target.click();
  return { clicked: true };
}
