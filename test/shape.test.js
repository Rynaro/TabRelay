import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStagedShape, recordShape, deriveShape } from '../extension/lib/shape.js';

test('getStagedShape: null when no memory for origin (AC-B2)', () => {
  assert.equal(getStagedShape({}, 'meet.google.com'), null);
  assert.equal(getStagedShape(undefined, 'meet.google.com'), null);
  assert.equal(getStagedShape({ 'meet.google.com': { shape: 'window' } }, null), null);
});

test('getStagedShape: returns the record when present (AC-B1)', () => {
  const origins = { 'meet.google.com': { shape: 'tab-promoted-window', observedKind: 'Window', lastUsed: 100 } };
  assert.deepEqual(getStagedShape(origins, 'meet.google.com'), {
    shape: 'tab-promoted-window',
    observedKind: 'Window',
    lastUsed: 100,
  });
});

test('recordShape: writes a new record without mutating the input map', () => {
  const origins = { 'a.com': { shape: 'screen', observedKind: 'Screen', lastUsed: 1 } };
  const next = recordShape(origins, 'b.com', 'window', 'Window', 500);

  assert.deepEqual(next['b.com'], { shape: 'window', observedKind: 'Window', lastUsed: 500 });
  assert.deepEqual(origins, { 'a.com': { shape: 'screen', observedKind: 'Screen', lastUsed: 1 } }, 'input untouched');
  assert.deepEqual(next['a.com'], origins['a.com'], 'existing entries preserved');
});

test('recordShape: overwrites an existing origin record', () => {
  const origins = { 'a.com': { shape: 'window', observedKind: 'Window', lastUsed: 1 } };
  const next = recordShape(origins, 'a.com', 'screen', 'Screen', 999);
  assert.deepEqual(next['a.com'], { shape: 'screen', observedKind: 'Screen', lastUsed: 999 });
});

test('deriveShape: a tab-promoted share is always "tab-promoted-window" regardless of raw screen kind', () => {
  assert.deepEqual(deriveShape({ wasPromoted: true, sharingState: { screen: 'Window' } }), {
    shape: 'tab-promoted-window',
    observedKind: 'Window',
  });
  assert.deepEqual(deriveShape({ wasPromoted: true, sharingState: { screen: 'Screen' } }), {
    shape: 'tab-promoted-window',
    observedKind: 'Screen',
  });
});

test('deriveShape: a direct-path "Screen" share maps to shape "screen"', () => {
  assert.deepEqual(deriveShape({ wasPromoted: false, sharingState: { screen: 'Screen' } }), {
    shape: 'screen',
    observedKind: 'Screen',
  });
});

test('deriveShape: a direct-path "Window"/"Application" share maps to shape "window"', () => {
  assert.equal(deriveShape({ wasPromoted: false, sharingState: { screen: 'Window' } }).shape, 'window');
  assert.equal(deriveShape({ wasPromoted: false, sharingState: { screen: 'Application' } }).shape, 'window');
});

test('deriveShape: a direct-path camera/mic-only share (no screen field) defaults to "window"', () => {
  const result = deriveShape({ wasPromoted: false, sharingState: { camera: true } });
  assert.equal(result.shape, 'window');
  assert.equal(result.observedKind, null);
});
