import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMeetingHost, pickMeetingTab } from '../extension/lib/meeting.js';

test('isMeetingHost: recognises the named call UIs', () => {
  assert.equal(isMeetingHost('meet.google.com'), true);
  assert.equal(isMeetingHost('teams.microsoft.com'), true);
  assert.equal(isMeetingHost('teams.live.com'), true);
});

test('isMeetingHost: Zoom/Webex apex and any subdomain', () => {
  assert.equal(isMeetingHost('zoom.us'), true);
  assert.equal(isMeetingHost('us02web.zoom.us'), true);
  assert.equal(isMeetingHost('app.zoom.us'), true);
  assert.equal(isMeetingHost('webex.com'), true);
  assert.equal(isMeetingHost('acme.webex.com'), true);
});

test('isMeetingHost: case-insensitive', () => {
  assert.equal(isMeetingHost('Meet.Google.Com'), true);
  assert.equal(isMeetingHost('US02WEB.ZOOM.US'), true);
});

test('isMeetingHost: non-meeting hosts are not matched', () => {
  // docs/slides are the CONTENT you present — never treated as a meeting host.
  assert.equal(isMeetingHost('docs.google.com'), false);
  assert.equal(isMeetingHost('example.com'), false);
});

test('isMeetingHost: no suffix-spoofing bypass', () => {
  assert.equal(isMeetingHost('notzoom.us'), false); // not a subdomain of zoom.us
  assert.equal(isMeetingHost('zoom.us.evil.com'), false); // apex only appears mid-string
  assert.equal(isMeetingHost('myzoom.us'), false);
});

test('isMeetingHost: bad input is falsy, never throws', () => {
  assert.equal(isMeetingHost(''), false);
  assert.equal(isMeetingHost(null), false);
  assert.equal(isMeetingHost(undefined), false);
  assert.equal(isMeetingHost(12345), false);
});

test('pickMeetingTab: null for empty/absent candidates', () => {
  assert.equal(pickMeetingTab([]), null);
  assert.equal(pickMeetingTab(null), null);
  assert.equal(pickMeetingTab(undefined), null);
});

test('pickMeetingTab: prefers a tab already showing in-call signals (camera/mic)', () => {
  const idle = { id: 1, lastAccessed: 5000, sharingState: undefined };
  const inCall = { id: 2, lastAccessed: 1000, sharingState: { camera: true } };
  assert.equal(pickMeetingTab([idle, inCall]), inCall);
});

test('pickMeetingTab: microphone alone also counts as an in-call signal', () => {
  const idle = { id: 1, lastAccessed: 5000 };
  const inCall = { id: 2, lastAccessed: 1000, sharingState: { microphone: true } };
  assert.equal(pickMeetingTab([idle, inCall]), inCall);
});

test('pickMeetingTab: falls back to the most recently accessed tab when no in-call signal exists', () => {
  const older = { id: 1, lastAccessed: 1000 };
  const newer = { id: 2, lastAccessed: 5000 };
  assert.equal(pickMeetingTab([older, newer]), newer);
});

test('pickMeetingTab: missing lastAccessed defaults to 0, never throws', () => {
  const noTimestamp = { id: 1 };
  const withTimestamp = { id: 2, lastAccessed: 10 };
  assert.equal(pickMeetingTab([noTimestamp, withTimestamp]), withTimestamp);
});
