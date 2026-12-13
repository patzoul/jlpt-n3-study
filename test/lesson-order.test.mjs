import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lessonOrder } from '../js/content.js';

const card = (id, type, level, frequencyTier) => ({ id, type, level, frequencyTier });

test('kanji of a new level come before words left over from earlier levels', () => {
  const cards = [
    card('v2', 'vocabulary', 2, 1), card('g3', 'grammar', 3), card('k3', 'kanji', 3, 2),
    card('v3', 'vocabulary', 3, 1), card('k3b', 'kanji', 3, 1),
  ];
  assert.deepEqual(cards.sort(lessonOrder).map((c) => c.id), ['k3b', 'k3', 'v2', 'v3', 'g3']);
});

test('leftover kanji from an earlier level go first of all', () => {
  const cards = [card('k4', 'kanji', 4), card('k2', 'kanji', 2)];
  assert.deepEqual(cards.sort(lessonOrder).map((c) => c.id), ['k2', 'k4']);
});

test('after the kanji, words and grammar keep syllabus order', () => {
  const cards = [card('g1', 'grammar', 1), card('v2', 'vocabulary', 2), card('v1', 'vocabulary', 1)];
  assert.deepEqual(cards.sort(lessonOrder).map((c) => c.id), ['v1', 'g1', 'v2']);
});
