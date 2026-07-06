import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSharing, isScreenSharing, describeSharingState } from '../extension/lib/sharing.js';

test('isSharing: false when sharingState absent', () => {
  assert.equal(isSharing({}), false);
  assert.equal(isSharing({ sharingState: undefined }), false);
});

test('isSharing: false when sharingState fields are all falsy', () => {
  assert.equal(isSharing({ sharingState: { screen: undefined, camera: false, microphone: false } }), false);
});

test('isSharing: true when screen is set (AC-C1)', () => {
  assert.equal(isSharing({ sharingState: { screen: 'Screen' } }), true);
});

test('isSharing: true when only camera or only microphone is true', () => {
  assert.equal(isSharing({ sharingState: { camera: true } }), true);
  assert.equal(isSharing({ sharingState: { microphone: true } }), true);
});

test('isScreenSharing: true only for a screen surface, never camera/mic-only', () => {
  assert.equal(isScreenSharing({ sharingState: { screen: 'Screen' } }), true);
  assert.equal(isScreenSharing({ sharingState: { screen: 'Window' } }), true);
  assert.equal(isScreenSharing({ sharingState: { screen: 'Application' } }), true);
  // The core fix: joining a meeting with camera/mic on is NOT screen sharing.
  assert.equal(isScreenSharing({ sharingState: { camera: true, microphone: true } }), false);
  assert.equal(isScreenSharing({ sharingState: {} }), false);
  assert.equal(isScreenSharing({}), false);
  assert.equal(isScreenSharing({ sharingState: undefined }), false);
});

test('describeSharingState: not sharing', () => {
  assert.equal(describeSharingState(null), 'Not sharing');
  assert.equal(describeSharingState({}), 'Not sharing');
});

test('describeSharingState: screen kinds map to readable phrases (AC-C2)', () => {
  assert.equal(describeSharingState({ screen: 'Screen' }), 'Sharing: entire screen');
  assert.equal(describeSharingState({ screen: 'Window' }), 'Sharing: a window');
  assert.equal(describeSharingState({ screen: 'Application' }), 'Sharing: an application window');
});

test('describeSharingState: unknown-but-truthy screen value degrades gracefully', () => {
  assert.equal(describeSharingState({ screen: 'SomeFutureValue' }), 'Sharing: SomeFutureValue');
});

test('describeSharingState: combines screen + camera + microphone', () => {
  assert.equal(
    describeSharingState({ screen: 'Screen', camera: true, microphone: true }),
    'Sharing: entire screen, camera, microphone',
  );
});

test('describeSharingState: camera/microphone-only (no screen field)', () => {
  assert.equal(describeSharingState({ camera: true }), 'Sharing: camera');
});
