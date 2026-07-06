import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPresentIntent, buildHintText, renderCoachHint, clearCoachHint, HINT_ELEMENT_ID } from '../extension/lib/coach.js';
import { canCaptureLiveThumbnail } from '../extension/lib/remote.js';

// lib/coach.js is the canonical, unit-tested twin of the actual shipped
// content script (extension/content/meet-coach.js), which must ship
// import/export-free (a declared content script is loaded as a plain
// classic script by Firefox, not an ES module) — see that file's header for
// the full rationale. Both implement the same detect/render contract.

function fakeButton({ aria = null, text = '' } = {}) {
  return {
    getAttribute(name) {
      return name === 'aria-label' ? aria : null;
    },
    get textContent() {
      return text;
    },
  };
}

function fakeDocument(elements) {
  const store = new Map();
  return {
    querySelectorAll: () => elements,
    getElementById: (id) => store.get(id) ?? null,
    createElement: (tag) => {
      // textContent is a tracked getter/setter (not a plain property) so
      // tests can assert whether a write actually happened — this is what
      // exposes the idempotent-write regression (see the test below): a
      // plain `hint.textContent = x` is a DOM mutation even when x is
      // unchanged, which is exactly what fed the content script's
      // MutationObserver feedback-loop bug.
      let text = '';
      const el = {
        tagName: tag,
        id: '',
        textContentWriteCount: 0,
        get textContent() {
          return text;
        },
        set textContent(value) {
          text = value;
          el.textContentWriteCount += 1;
        },
        children: [],
        remove: () => store.delete(el.id),
      };
      return el;
    },
    body: {
      appendChild: (el) => {
        store.set(el.id, el);
        return el;
      },
    },
  };
}

test('coach renders in-page hint on present intent', () => {
  // AC-322: present-intent detected -> in-page hint naming the
  // SHARING-marked window, never touching the OS picker (there is no
  // picker-related API surface anywhere in this module).
  const presentButton = fakeButton({ aria: 'Present now' });
  const doc = fakeDocument([presentButton]);

  assert.equal(detectPresentIntent(doc), true);

  const hintText = buildHintText();
  const hint = renderCoachHint(doc, hintText);

  assert.equal(hint.id, HINT_ELEMENT_ID);
  assert.match(hint.textContent, /share picker/i);
  assert.match(hint.textContent, /SHARING/);
});

test('detectPresentIntent: locale-aware and case-insensitive', () => {
  assert.equal(detectPresentIntent(fakeDocument([fakeButton({ aria: 'PRESENT NOW' })])), true);
  assert.equal(detectPresentIntent(fakeDocument([fakeButton({ text: 'Apresentar agora' })])), true);
});

test('detectPresentIntent: false when no present-affordance is on the page', () => {
  const doc = fakeDocument([fakeButton({ aria: 'Chat with everyone' }), fakeButton({ text: 'People' })]);
  assert.equal(detectPresentIntent(doc), false);
});

test('renderCoachHint: idempotent — a second call updates rather than duplicates', () => {
  const doc = fakeDocument([]);
  renderCoachHint(doc, 'first');
  const hint = renderCoachHint(doc, 'second');
  assert.equal(hint.textContent, 'second');
});

test('regression: renderCoachHint never writes textContent when the value has not changed', () => {
  // Root-cause regression for a live-reported bug: content/meet-coach.js
  // drives this from a MutationObserver watching document.body with
  // {childList:true, subtree:true}. An unconditional `textContent =`
  // assignment is itself a mutation even when the value is unchanged, which
  // would re-trigger that same observer — a self-triggering feedback loop
  // for as long as present-intent stays detected. Repeated calls with the
  // SAME text must not touch the DOM at all after the first write.
  const doc = fakeDocument([]);
  const first = renderCoachHint(doc, 'same text');
  assert.equal(first.textContentWriteCount, 1, 'the initial render is one real write');

  const second = renderCoachHint(doc, 'same text');
  assert.equal(second.textContentWriteCount, 1, 'an identical re-render performs NO additional write');

  const third = renderCoachHint(doc, 'different text');
  assert.equal(third.textContentWriteCount, 2, 'a genuine change still writes exactly once');
});

test('clearCoachHint: removes the hint element', () => {
  const doc = fakeDocument([]);
  renderCoachHint(doc, 'hello');
  assert.ok(doc.getElementById(HINT_ELEMENT_ID));
  clearCoachHint(doc);
  assert.equal(doc.getElementById(HINT_ELEMENT_ID), null);
});

test('buildHintText: names the marker prefix, not a captured tab title', () => {
  // Bug fix note: this used to take an `originalTitle` param and embed it
  // into the marker text. The window marker is now `titlePreface` (Firefox
  // composes the rest of the title itself, in a format this extension
  // doesn't control) — the hint therefore always names just the guaranteed-
  // present prefix, with no parameters to vary.
  assert.equal(buildHintText.length, 0, 'takes no parameters any more');
  assert.match(buildHintText(), /SHARING/);
});

test('no all_urls capture without grant', () => {
  // AC-327: the confidence-preview code path (promote-time snapshot via
  // activeTab, or a live Enhanced-Control refresh) must never attempt an
  // <all_urls>-requiring capture without the grant. The one gate both the
  // coaching/snapshot feature and the opt-in remote tier share (see
  // lib/remote.js's "Consolidation" note) defaults closed.
  assert.equal(canCaptureLiveThumbnail(), false, 'no input at all -> closed');
  assert.equal(canCaptureLiveThumbnail({ hasEnhancedControl: false }), false, 'explicit default build -> closed');
  assert.equal(canCaptureLiveThumbnail({ hasEnhancedControl: true }), true, 'only opens once granted');
});
