// lib/launcher.js — Fast Share Launcher decision logic (AC-A1, AC-A2, AC-B1,
// AC-B2). Pure composition of promotability + per-origin memory; kept
// separate from lib/promotability.js and lib/shape.js so each concern is
// independently testable, and from background.js so no browser.* call is
// needed to exercise the decision table.

/**
 * @typedef {object} LaunchDecision
 * @property {"promote"|"direct"} action
 * @property {string|null} reason  one-line, user-facing reason (AC-A2 / AC-B1)
 */

/**
 * @param {{promotability: {promotable: boolean, reason: string|null}, stagedShape: "tab-promoted-window"|"window"|"screen"|null|undefined}} input
 * @returns {LaunchDecision}
 */
export function decideLaunchAction({ promotability, stagedShape }) {
  if (!promotability || !promotability.promotable) {
    return { action: 'direct', reason: promotability?.reason ?? 'This tab cannot be promoted.' };
  }

  if (stagedShape === 'window' || stagedShape === 'screen') {
    return {
      action: 'direct',
      reason: `Remembered: last share on this site used a ${stagedShape}. Jumping straight to the picker.`,
    };
  }

  // No memory yet, or memory says "tab-promoted-window" -> default to
  // promotion when viable (AC-B2).
  return { action: 'promote', reason: null };
}
