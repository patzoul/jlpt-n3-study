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

// ---------------------------------------------------------- vocabulary

test('spelling questions offer only made-up spellings besides the answer', () => {
  const real = new Set(vocabulary.map((s) => s.characters));
  const questions = buildRound(vocabulary, 'spelling', { count: Infinity, rng: seeded(7) });
  assert.ok(questions.length >= 1200, `only ${questions.length} spelling questions`);
  questions.forEach((q) => {
    assertChoices(q);
    assert.equal(q.example.ja.slice(q.start, q.end), q.word, `${q.word} sits where it says`);
    q.choices.filter((c) => c !== q.answer).forEach((wrong) => {
      assert.ok(!real.has(wrong), `${wrong} is a real N3 word`);
      assert.equal([...wrong].length, [...q.word].length, `${wrong} for ${q.word}`);
    });
  });
});

test('one-kanji words are never offered another kanji with their own reading', () => {
  const skin = vocabulary.find((s) => s.characters === '肌');
  if (skin && skin.exam.spelling) assert.ok(!skin.exam.spelling.includes('膚'));
});

const sharesMeaning = (a, b) => {
  const mine = new Set(a.meanings.map((m) => m.toLowerCase().trim()));
  return b.meanings.some((m) => mine.has(m.toLowerCase().trim()));
};
const byWord = new Map(vocabulary.map((s) => [s.characters, s]));

test('context questions: the wrong words share no meaning with the answer', () => {
  const questions = buildRound(vocabulary, 'context', { count: 500, rng: seeded(8) });
  assert.equal(questions.length, 500);
  questions.forEach((q) => {
    assertChoices(q);
    const answer = byWord.get(q.answer);
    q.choices.filter((c) => c !== q.answer).forEach((wrong) => {
      const other = byWord.get(wrong);
      assert.ok(!sharesMeaning(answer, other), `${wrong} could mean ${q.answer}`);
      assert.equal(other.exam.pos, answer.exam.pos, `${wrong} is not a ${answer.exam.pos}`);
    });
  });
});

test('paraphrase questions: the answer is a listed partner, the rest are not', () => {
  const questions = buildRound(vocabulary, 'paraphrase', { count: Infinity, rng: seeded(9) });
  assert.ok(questions.length >= 150, `only ${questions.length} paraphrase questions`);
  questions.forEach((q) => {
    assertChoices(q);
    const subject = byWord.get(q.word);
    assert.ok(subject.exam.synonyms.includes(q.answer));
    assert.ok(!q.choices.includes(q.word), 'the word itself is not a choice');
    q.choices.filter((c) => c !== q.answer).forEach((wrong) => {
      assert.ok(!subject.exam.synonyms.includes(wrong), `${wrong} is also a partner of ${q.word}`);
      assert.ok(!sharesMeaning(subject, byWord.get(wrong)), `${wrong} shares a meaning with ${q.word}`);
    });
  });
});

test('usage questions: one real sentence, three with the word swapped in', () => {
  const questions = buildRound(vocabulary, 'usage', { count: 300, rng: seeded(10) });
  assert.equal(questions.length, 300);
  questions.forEach((q) => {
    assertChoices(q);
    assert.equal(q.answer, q.example.ja);
    q.choices.forEach((sentence) => assert.ok(sentence.includes(q.word), sentence));
    assert.ok(['noun', 'suru-noun', 'verb', 'i-adj', 'na-adj'].includes(byWord.get(q.word).exam.pos));
  });
});

test('a word is only placed where the sentence uses it as that word', () => {
  const view = vocabulary.find((s) => s.characters === '眺め');
  const [index, start] = view.exam.at || [];
  if (view.exam.at) {
    const after = view.examples[index].ja.slice(start + 2, start + 3);
    assert.notEqual(after, 'た', '眺め placed inside the verb 眺めた');
  }
});
