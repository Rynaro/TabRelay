import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopPresentingInPage } from '../extension/lib/meet-present.js';

// stopPresentingInPage runs in the page (injected). Here we drive it against a
// hand-built fake `document` — the same shape scripting.executeScript would
// expose — to cover the match/click/honest-miss logic without a real browser.

function fakeButton({ aria = null, text = '' } = {}) {
  return {
    clicks: 0,
    getAttribute(name) {
      return name === 'aria-label' ? aria : null;
    },
    get textContent() {
      return text;
    },
    click() {
      this.clicks += 1;
    },
  };
}

function withDocument(elements, run) {
  const prev = globalThis.document;
  globalThis.document = { querySelectorAll: () => elements };
  try {
    return run();
  } finally {
    globalThis.document = prev;
  }
}

test('stopPresentingInPage: clicks the button whose aria-label is the stop control', () => {
  const stop = fakeButton({ aria: 'Stop presenting' });
  const other = fakeButton({ aria: 'Turn off microphone' });
  const res = withDocument([other, stop], () => stopPresentingInPage());
  assert.deepEqual(res, { clicked: true });
  assert.equal(stop.clicks, 1);
  assert.equal(other.clicks, 0, 'unrelated controls are never clicked');
});

test('stopPresentingInPage: falls back to visible text when there is no aria-label', () => {
  const stop = fakeButton({ text: '  Stop presenting  ' });
  const res = withDocument([stop], () => stopPresentingInPage());
  assert.deepEqual(res, { clicked: true });
  assert.equal(stop.clicks, 1);
});

test('stopPresentingInPage: case-insensitive and locale-aware', () => {
  const stop = fakeButton({ aria: 'DEIXAR DE APRESENTAR' });
  const res = withDocument([stop], () => stopPresentingInPage());
  assert.equal(res.clicked, true);
  assert.equal(stop.clicks, 1);
});

test('stopPresentingInPage: reports honestly (never throws) when no stop control exists', () => {
  const res = withDocument([fakeButton({ aria: 'Chat with everyone' }), fakeButton({ text: 'People' })], () =>
    stopPresentingInPage(),
  );
  assert.deepEqual(res, { clicked: false, reason: 'stop-control-not-found' });
});

test('stopPresentingInPage: ignores unlabelled buttons rather than clicking blindly', () => {
  const res = withDocument([fakeButton({}), fakeButton({ aria: '' })], () => stopPresentingInPage());
  assert.equal(res.clicked, false);
});
