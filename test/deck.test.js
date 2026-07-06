import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, indexOfTab, nextIndex, prevIndex, reconcileDeck } from '../extension/lib/deck.js';

const a = { tabId: 1, title: 'A', favIconUrl: null, originWindowId: 1, originIndex: 0 };
const b = { tabId: 2, title: 'B', favIconUrl: null, originWindowId: 2, originIndex: 0 };
const c = { tabId: 3, title: 'C', favIconUrl: null, originWindowId: 3, originIndex: 0 };

test('add appends an ordered deck entry', () => {
  // AC-311: a promotable tab added to the deck gains an ordered entry.
  const before = [a];
  const after = addEntry(before, b);
  assert.deepEqual(before, [a], 'input untouched');
  assert.deepEqual(after, [a, b]);
});

test('add is a no-op (still a new array) when the tab is already in the deck', () => {
  const after = addEntry([a, b], { ...b, title: 'renamed' });
  assert.deepEqual(after, [a, b], 'no duplicate, existing entry unchanged');
  assert.notEqual(after, undefined);
});

test('indexOfTab: finds the entry, -1 when absent', () => {
  assert.equal(indexOfTab([a, b, c], 2), 1);
  assert.equal(indexOfTab([a, b, c], 999), -1);
  assert.equal(indexOfTab(null, 1), -1);
});

test('nextIndex: wraps around a 3-entry deck', () => {
  assert.equal(nextIndex([a, b, c], 0), 1);
  assert.equal(nextIndex([a, b, c], 1), 2);
  assert.equal(nextIndex([a, b, c], 2), 0);
});

test('nextIndex: null when the deck has fewer than two entries', () => {
  assert.equal(nextIndex([a], 0), null);
  assert.equal(nextIndex([], 0), null);
  assert.equal(nextIndex(null, 0), null);
});

test('prevIndex: wraps around a 3-entry deck', () => {
  assert.equal(prevIndex([a, b, c], 0), 2);
  assert.equal(prevIndex([a, b, c], 1), 0);
  assert.equal(prevIndex([a, b, c], 2), 1);
});

test('prevIndex: null when the deck has fewer than two entries', () => {
  assert.equal(prevIndex([a], 0), null);
  assert.equal(prevIndex([], 0), null);
});

test('nextIndex/prevIndex: a 2-entry deck just toggles back and forth', () => {
  assert.equal(nextIndex([a, b], 0), 1);
  assert.equal(nextIndex([a, b], 1), 0);
  assert.equal(prevIndex([a, b], 0), 1);
  assert.equal(prevIndex([a, b], 1), 0);
});

test('wake reconcile drops dead deck entries', () => {
  // AC-314: entries whose tab no longer exists are dropped on wake.
  const deck = { entries: [a, b, c], hostedIndex: 0 };
  const result = reconcileDeck(deck, new Set([1, 3]));
  assert.deepEqual(result.entries, [a, c]);
});

test('wake reconcile re-clamps hostedIndex if the hosted entry itself was dropped', () => {
  const deck = { entries: [a, b, c], hostedIndex: 1 }; // b is hosted
  const result = reconcileDeck(deck, new Set([1, 3])); // b's tab is gone
  assert.deepEqual(result.entries, [a, c]);
  assert.equal(result.hostedIndex, 0, 'falls back to 0 when the hosted tab was itself dropped');
});

test('wake reconcile keeps hostedIndex pointing at the same tab when it survives', () => {
  const deck = { entries: [a, b, c], hostedIndex: 2 }; // c is hosted
  const result = reconcileDeck(deck, new Set([1, 2, 3]));
  assert.deepEqual(result.entries, [a, b, c]);
  assert.equal(result.hostedIndex, 2);
});

test('wake reconcile: null/empty deck reconciles to an empty deck', () => {
  assert.deepEqual(reconcileDeck(null, [1, 2]), { entries: [], hostedIndex: 0 });
  assert.deepEqual(reconcileDeck({ entries: [] }, [1, 2]), { entries: [], hostedIndex: 0 });
});
