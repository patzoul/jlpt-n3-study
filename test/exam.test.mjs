// Exam-style questions: every one must have exactly one right answer among
// four different choices, and fit the sentence it was cut from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { buildRound, available, misreadings, wrongReadings } from '../js/exam.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (name) => JSON.parse(readFileSync(join(root, 'content', name), 'utf8'));
const vocabulary = load('vocabulary.json');
const grammar = load('grammar.json');
const all = [...vocabulary, ...grammar];

// A small seeded generator, so a failure can be reproduced.
function seeded(seed) {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value / 2147483648;
  };
}

function assertChoices(question) {
  assert.equal(question.choices.length, 4, `${question.subjectId}: four choices`);
  assert.equal(new Set(question.choices).size, 4, `${question.subjectId}: choices differ`);
  assert.equal(question.choices.filter((c) => c === question.answer).length, 1,
    `${question.subjectId}: the answer is among them once`);
}

test('every grammar sentence with a blank makes a sound question', () => {
  const questions = buildRound(grammar, 'blank', { count: Infinity, rng: seeded(1) });
  assert.equal(questions.length, available(grammar, 'blank'));
  assert.ok(questions.length >= 290, `only ${questions.length} blank questions`);
  questions.forEach((q) => {
    assertChoices(q);
    assert.equal(q.example.ja.split(q.gap).length - 1, 1, `${q.subjectId}: gap occurs once`);
  });
});

test('order questions put the pieces back into the sentence', () => {
  const questions = buildRound(grammar, 'order', { count: Infinity, rng: seeded(2) });
  assert.ok(questions.length >= 250, `only ${questions.length} order questions`);
  questions.forEach((q) => {
    assertChoices(q);
    assert.equal(q.before + q.pieces.join('') + q.after, q.example.ja, q.subjectId);
    assert.equal(q.answer, q.pieces[q.star]);
    assert.equal(q.star, 2, 'the ★ is the third slot, as on the paper');
  });
});

test('reading questions offer only wrong readings besides the answer', () => {
  const readings = new Map();
  vocabulary.forEach((s) => {
    const set = readings.get(s.characters) || new Set();
    (s.readings || [s.reading]).forEach((r) => set.add(r));
    readings.set(s.characters, set);
  });
  const questions = buildRound(vocabulary, 'reading', { count: 400, rng: seeded(3) });
  assert.equal(questions.length, 400);
  questions.forEach((q) => {
    assertChoices(q);
    assert.ok(q.example.ja.includes(q.word), `${q.word} is in its sentence`);
    q.choices.filter((c) => c !== q.answer).forEach((wrong) => {
      assert.ok(!readings.get(q.word).has(wrong), `${wrong} is a real reading of ${q.word}`);
    });
  });
});

test('misreadings are the slips the exam tests', () => {
  const slips = misreadings('がっこう');
  assert.ok(slips.includes('がこう'), 'drops the small っ');
  assert.ok(slips.includes('がっこ'), 'drops the long vowel');
  assert.ok(slips.includes('かっこう'), 'drops the dakuten');
  assert.ok(!slips.includes('がっこう'));
  assert.ok(misreadings('しゅっしん').includes('しゅしん'));
  assert.ok(misreadings('せんせい').includes('せんせ'));
});

test('misreadings are never impossible spellings', () => {
  const bad = /^[ゃゅょっん]|っ$|[んっう]っ|ん[あいうえお]|うう/;
  vocabulary.forEach((s) => {
    misreadings(s.reading).forEach((r) => {
      assert.ok(!bad.test(r), `${s.reading} → ${r}`);
    });
  });
});

test('wrong readings come from different slips where they can', () => {
  const picked = wrongReadings('りょこう', new Set(['りょこう']), seeded(4));
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked).size, 3);
  assert.ok(!picked.includes('りょこう'));
});

test('a round is drawn only from the cards it is given', () => {
  const one = grammar.find((g) => g.id === 'g-041');
  const questions = buildRound([one], 'blank', { rng: seeded(5) });
  assert.equal(questions.length, 2);
  questions.forEach((q) => assert.equal(q.subjectId, 'g-041'));
  assert.equal(buildRound([], 'reading').length, 0);
});

test('a word with two readings is never asked, since both would be right', () => {
  const questions = buildRound(vocabulary, 'reading', { count: Infinity, rng: seeded(6) });
  const asked = new Set(questions.map((q) => q.subjectId));
  vocabulary
    .filter((s) => (s.readings || []).length > 1)
    .forEach((s) => assert.ok(!asked.has(s.id), s.characters));
});
