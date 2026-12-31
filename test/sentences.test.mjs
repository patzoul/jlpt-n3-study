import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../content/${name}.json`, import.meta.url)));
const words = read('vocabulary');
const cards = [...read('kanji'), ...words, ...read('grammar')];
const ruby = ({ furigana }) => furigana.map(([text, reading]) => (reading ? `${text}[${reading}]` : text)).join('');

test('a sentence does not only contain its word inside another word', () => {
  const inside = {
    うがい: 'ほうがいい', プロ: 'プロジェクト', スター: 'ポスター', そして: 'ぼそぼそして',
    借り: '借りた', 教え: '教えて', 向く: '振り向く', マイク: 'マイクは',
  };
  for (const [characters, other] of Object.entries(inside)) {
    const word = words.find((c) => c.characters === characters);
    assert.ok(word.examples.length, characters);
    for (const { ja } of word.examples) {
      assert.ok(ja.includes(characters) && !ja.includes(other), `${characters}: ${ja}`);
    }
  }
});

test('common words are not shown with a reading they do not have', () => {
  const wrong = ['一人[いちにん]', '二人[ににん]', '１人[１にん]', '大[だい]きな', '入[い]り口[くち]', '一目[いちもく]で', '歪[いが]ん', '日[にち]ごと'];
  for (const card of cards) {
    for (const example of card.examples) {
      const shown = ruby(example);
      for (const reading of wrong) assert.ok(!shown.includes(reading), `${card.characters}: ${shown}`);
    }
  }
});

test('金 on its own is read かね for money and きん for gold', () => {
  const shown = [...new Set(cards.flatMap((card) => card.examples.map(ruby)))];
  const money = shown.filter((text) => /(^|[^\]])金\[かね\]/.test(text));
  const gold = shown.filter((text) => /(^|[^\]])金\[きん\]/.test(text));
  assert.ok(money.length > 3);
  assert.ok(gold.length && gold.every((text) => text.includes('金[きん]の指輪')), gold.join(' '));
});
