import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostnameFromUrl } from '../extension/lib/origin.js';

test('hostnameFromUrl: extracts plain hostname from https URL', () => {
  assert.equal(hostnameFromUrl('https://meet.google.com/abc-defg-hij'), 'meet.google.com');
});

test('hostnameFromUrl: extracts hostname from http URL', () => {
  assert.equal(hostnameFromUrl('http://example.com/'), 'example.com');
});

test('hostnameFromUrl: lowercases the hostname', () => {
  assert.equal(hostnameFromUrl('https://MEET.Google.COM/x'), 'meet.google.com');
});

test('hostnameFromUrl: treats subdomains as distinct origins (documented simplification)', () => {
  assert.equal(hostnameFromUrl('https://app.example.com/'), 'app.example.com');
  assert.equal(hostnameFromUrl('https://beta.example.com/'), 'beta.example.com');
});

test('hostnameFromUrl: returns null for about: pages', () => {
  assert.equal(hostnameFromUrl('about:blank'), null);
  assert.equal(hostnameFromUrl('about:preferences'), null);
});

test('hostnameFromUrl: returns null for moz-extension: pages', () => {
  assert.equal(hostnameFromUrl('moz-extension://abc-123/popup/popup.html'), null);
});

test('hostnameFromUrl: returns null for file: URLs', () => {
  assert.equal(hostnameFromUrl('file:///home/user/notes.txt'), null);
});

test('hostnameFromUrl: returns null for undefined/empty/garbage input', () => {
  assert.equal(hostnameFromUrl(undefined), null);
  assert.equal(hostnameFromUrl(null), null);
  assert.equal(hostnameFromUrl(''), null);
  assert.equal(hostnameFromUrl('not a url'), null);
});
