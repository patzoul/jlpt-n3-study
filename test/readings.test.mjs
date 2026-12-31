import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkAnswer } from '../js/answer.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const source = read('sources/kanji_wk');
const kanji = read('kanji');
const words = read('vocabulary');
const card = (cards, characters) => cards.find((c) => c.characters === characters);

test('a kanji card has on and kun readings wherever its source does', () => {
  for (const { characters, readingsOn, readingsKun } of kanji) {
    const { readings_on: on, readings_kun: kun } = source[characters];
    assert.equal(readingsOn.length > 0, on.length > 0, `${characters}: on'yomi`);
    assert.equal(readingsKun.length > 0, kun.length > 0, `${characters}: kun'yomi`);
  }
});

test('kun readings only WaniKani lists are not filed under on readings', () => {
  const kun = { 平: 'たいら', 部: 'へ', 葉: 'ば', 情: 'なさけ', 果: 'くだ', 腹: 'なか', 浮: 'うわ', 逃: 'の' };
  for (const [characters, reading] of Object.entries(kun)) {
    const { readingsOn, readingsKun } = card(kanji, characters);
    assert.ok(readingsKun.includes(reading) && !readingsOn.includes(reading), characters);
  }
  assert.ok(card(kanji, '察').readingsOn.includes('さっ'));
});

test('a single-kanji word shows the readings of its kanji without accepting them', () => {
  for (const word of words) {
    assert.equal(Boolean(word.kanjiReadings), word.characters in source, word.characters);
  }
  const fish = card(words, '魚');
  assert.deepEqual(fish.kanjiReadings.on, ['ぎょ']);
  assert.equal(checkAnswer(fish, 'reading', 'uo'), true);
  assert.equal(checkAnswer(fish, 'reading', 'gyo'), false);
  assert.deepEqual(card(words, '夜').kanjiReadings, { on: ['や'], kun: ['よ', 'よる'] });
});
