// lib/origin.js — origin-key derivation.
//
// Simplification (documented, see README "Assumptions"): TabRelay keys
// per-origin memory by the *plain hostname* (e.g. "meet.google.com"), not a
// proper eTLD+1 (public-suffix-aware) registrable domain. We deliberately do
// not vendor/depend on a public-suffix list library to keep the extension
// dependency-free and the permission surface minimal. Consequence: two
// different subdomains of the same real-world site (e.g. "app.example.com"
// and "beta.example.com") are treated as distinct origins for memory
// purposes. This is an accepted MVP tradeoff — the meeting targets named in
// the spec (meet.google.com, *.zoom.us, teams.microsoft.com) each expose a
// single stable hostname for the actual call UI, so the simplification does
// not degrade the primary use case.

/**
 * Derive the origin-key (hostname) used for per-origin share-shape memory.
 * Returns null for URLs we should never key memory on (no href, unparsable,
 * or non-http(s) schemes such as about:, moz-extension:, file:, data:).
 *
 * @param {string|undefined|null} url
 * @returns {string|null}
 */
export function hostnameFromUrl(url) {
  if (typeof url !== 'string' || url.length === 0) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (!parsed.hostname) {
    return null;
  }

  return parsed.hostname.toLowerCase();
}
