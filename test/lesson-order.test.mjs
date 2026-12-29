import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { lessonPlan, mixWords, WINDOW } from '../js/lesson-order.js';
import { isUnlocked } from '../js/content.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const deck = [...read('kanji'), ...read('vocabulary'), ...read('grammar')];
const deckWords = deck.filter((card) => card.type === 'vocabulary');

const card = (id, type, level, extra = {}) => ({ id, type, level, ...extra });
const word = (id, zipf, difficulty, level = 1) => card(id, 'vocabulary', level, { zipf, difficulty });
const ids = (cards) => cards.map((c) => c.id);
const plan = (cards, progress = new Map()) => ids(lessonPlan(
  cards.filter((c) => !progress.has(c.id)), cards, progress
));

test('kanji come before every word, the earliest level first', () => {
  const cards = [word('v2', 6, 1, 2), card('k4', 'kanji', 4), card('g1', 'grammar', 1), card('k2', 'kanji', 2)];
  assert.deepEqual(plan(cards).slice(0, 2), ['k2', 'k4']);
});

test('the most used words come first, whatever their level', () => {
  const cards = [word('rare', 2, 10, 1), word('common', 6, 10, 9), word('middling', 4, 10, 5)];
  assert.deepEqual(ids(mixWords(cards)), ['common', 'middling', 'rare']);
});

test('easy, medium and hard words take turns', () => {
  const easy = [word('e1', 5.9, 0), word('e2', 5.8, 1), word('e3', 5.7, 2)];
  const medium = [word('m1', 5.6, 20), word('m2', 5.5, 21), word('m3', 5.4, 22)];
  const hard = [word('h1', 5.3, 60), word('h2', 5.2, 61), word('h3', 5.1, 62)];
  const words = [...hard, ...easy, ...medium];
  assert.deepEqual(ids(mixWords(words)), ['e1', 'm1', 'h1', 'e2', 'm2', 'h2', 'e3', 'm3', 'h3']);
  assert.deepEqual(ids(mixWords(words, 2)).slice(0, 3), ['h1', 'e1', 'm1']);
});

test('a rare word is not brought forward just for the mix', () => {
  const common = Array.from({ length: 2 * WINDOW }, (_, i) => word(`c${i}`, 6 - i / 100, i));
  const rare = Array.from({ length: WINDOW }, (_, i) => word(`r${i}`, 2 - i / 100, 100 + i));
  const order = ids(mixWords([...rare, ...common]));
  assert.ok(order.slice(0, WINDOW).every((id) => id.startsWith('c')));
});

test('grammar is spread among the words, and never two in a row while words wait', () => {
  const words = Array.from({ length: 40 }, (_, i) => word(`v${i}`, 5, i));
  const grammar = Array.from({ length: 4 }, (_, i) => card(`g${i}`, 'grammar', i + 1));
  const cards = [...grammar, ...words];
  const at = (order) => order.map((id, i) => (id[0] === 'g' ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(at(plan(cards)), [10, 21, 32, 43]);
  // Far behind on grammar: every other card, not a run of it.
  const progress = new Map(words.slice(0, 30).map((w) => [w.id, {}]));
  assert.deepEqual(at(plan(cards, progress)), [0, 2, 4, 13]);
});

test('every waiting card is in the plan once, also with a deck that has no frequencies', () => {
  const older = deck.map(({ zipf, difficulty, ...rest }) => rest);
  for (const cards of [deck, older]) {
    const order = plan(cards);
    assert.equal(order.length, cards.length);
    assert.equal(new Set(order).size, cards.length);
  }
});

test('every word in the deck has a frequency and a difficulty', () => {
  for (const { id, zipf, difficulty } of deckWords) {
    assert.ok(zipf >= 1 && zipf < 8, `${id}: zipf ${zipf}`);
    assert.ok(Number.isFinite(difficulty) && difficulty >= 0, `${id}: difficulty ${difficulty}`);
  }
  const zipf = new Map(deckWords.map((w) => [w.characters, w.zipf]));
  for (const [common, rare] of [['そして', 'すなわち'], ['日本', '足袋'], ['嫌う', '綴じる'], ['考え', '泳ぎ']]) {
    assert.ok(zipf.get(common) > zipf.get(rare), `${common} should be more common than ${rare}`);
  }
});

test('lessons from the real deck mix difficulties while keeping to common words', () => {
  // Level 20, with every kanji so far at Guru.
  const progress = new Map(deck
    .filter((c) => c.type === 'kanji' && c.level <= 20)
    .map((c) => [c.id, { stage: 5 }]));
  const waiting = deckWords.filter((w) => isUnlocked(w, 20, progress));
  const first = mixWords(waiting).slice(0, 100);
  const ranks = waiting.map((w) => w.difficulty).sort((a, b) => a - b);
  const third = (w) => Math.floor((ranks.indexOf(w.difficulty) * 3) / waiting.length);
  let mixed = 0;
  for (let i = 0; i < 100; i += 5) {
    if (new Set(first.slice(i, i + 5).map(third)).size === 3) mixed += 1;
  }
  // Not every lesson: when no hard word is common enough, frequency wins.
  assert.ok(mixed >= 15, `only ${mixed} of 20 lessons have easy, medium and hard words`);
  const cutoff = waiting.map((w) => w.zipf).sort((a, b) => b - a)[99 + WINDOW];
  assert.ok(first.every((w) => w.zipf >= cutoff));
});
