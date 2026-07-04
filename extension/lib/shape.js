// lib/shape.js — per-origin share-shape memory (AC-B1/AC-B2) and shape
// derivation from an observed sharingState (verified-fact #4: store the
// actual observed surface kind, not just the staged shape).
//
// Shape enum (per spec §5 state shape): "tab-promoted-window" | "window" | "screen".
// This describes *how TabRelay staged* the share, not necessarily which
// literal sharingState.screen value Firefox reported (see deriveShape).

/**
 * @typedef {object} OriginRecord
 * @property {"tab-promoted-window"|"window"|"screen"} shape
 * @property {string|null} observedKind  raw sharingState.screen value, if any
 * @property {number} lastUsed  Date.now() epoch ms
 */

/**
 * Read the remembered shape for an origin (AC-B1: "prior completed share on
 * origin X with staged shape S"). Returns the whole record, or null if there
 * is no memory yet (AC-B2).
 *
 * @param {Record<string, OriginRecord>|undefined|null} origins
 * @param {string|null} hostname
 * @returns {OriginRecord|null}
 */
export function getStagedShape(origins, hostname) {
  if (!hostname || !origins) return null;
  return origins[hostname] ?? null;
}

/**
 * Return a *new* origins map with hostname's record set/overwritten. Never
 * mutates the input (background.js persists the return value to
 * storage.local).
 *
 * @param {Record<string, OriginRecord>|undefined|null} origins
 * @param {string} hostname
 * @param {"tab-promoted-window"|"window"|"screen"} shape
 * @param {string|null} observedKind
 * @param {number} now
 * @returns {Record<string, OriginRecord>}
 */
export function recordShape(origins, hostname, shape, observedKind, now) {
  return {
    ...(origins ?? {}),
    [hostname]: { shape, observedKind: observedKind ?? null, lastUsed: now },
  };
}

/**
 * Derive the canonical shape enum + raw observed kind once `sharingState`
 * confirms an active share (AC-B2: "records the shape once sharingState
 * confirms an active share").
 *
 * - If TabRelay itself promoted the tab into a popup window for this share,
 *   the staged shape is always "tab-promoted-window" — that is the
 *   mechanism TabRelay used, independent of which literal sharingState.screen
 *   value Firefox happens to report for a single-tab popup window.
 * - Otherwise (direct/fallback path, AC-A2), the shape follows the observed
 *   surface: "Screen" -> "screen"; "Window" | "Application" | any other
 *   truthy-but-unrecognized value, or camera/mic-only shares with no
 *   `screen` field -> the coarser "window" bucket (documented tradeoff —
 *   the spec's 3-value enum has no dedicated camera/mic-only bucket).
 *
 * @param {{wasPromoted: boolean, sharingState?: {screen?: string, camera?: boolean, microphone?: boolean}}} input
 * @returns {{shape: "tab-promoted-window"|"window"|"screen", observedKind: string|null}}
 */
export function deriveShape({ wasPromoted, sharingState }) {
  const observedKind = sharingState?.screen ?? null;

  if (wasPromoted) {
    return { shape: 'tab-promoted-window', observedKind };
  }

  if (observedKind === 'Screen') {
    return { shape: 'screen', observedKind };
  }

  return { shape: 'window', observedKind };
}
