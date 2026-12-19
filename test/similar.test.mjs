// Look-alike kanji groups: the data, and how Browse filters it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { filterGroups, groupsForMissed, lookalikesOf } from '../js/similar-view.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => JSON.parse(readFileSync(join(root, 'content', name), 'utf-8'));
const groups = read('similar.json');
const kanji = new Map(read('kanji.json').map((card) => [card.id, card]));

test('every group is real, holds an N3 kanji, and names each kanji in its note', () => {
  assert.ok(groups.length > 100);
  for (const group of groups) {
    const chars = group.kanji.map((member) => member.characters);
    const where = chars.join('');
    assert.ok(chars.length >= 2 && new Set(chars).size === chars.length, where);
    assert.ok(group.kanji.some((member) => member.id), `${where}: no N3 kanji`);
    for (const member of group.kanji) {
      if (member.id) {
        assert.equal(kanji.get(member.id)?.characters, member.characters, where);
      } else {
        assert.ok(member.meaning && member.reading, `${where}: ${member.characters} lacks a meaning or reading`);
      }
      assert.ok(group.note.includes(member.characters), `${where}: note leaves out ${member.characters}`);
    }
  }
});

const getSubject = (id) => kanji.get(id);

test('groups come in level order and follow the level filter', () => {
  const all = filterGroups(groups, getSubject);
  assert.equal(all.length, groups.length);
  const firsts = all.map((group) => group.first);
  assert.deepEqual(firsts, [...firsts].sort((a, b) => a - b));
  const level3 = filterGroups(groups, getSubject, { level: '3' });
  assert.ok(level3.length > 0);
  assert.ok(level3.every((group) => group.levels.includes(3)));
});

test('search finds a group by any of its kanji, including ones outside the deck', () => {
  const found = filterGroups(groups, getSubject, { query: '犬' });
  assert.ok(found.some((group) => group.members.some((m) => m.characters === '太')));
  assert.equal(filterGroups(groups, getSubject, { query: 'zzzz' }).length, 0);
});

test('look-alikes of a kanji gather every group it is in, once each', () => {
  const chars = lookalikesOf(groups, '次').map((member) => member.characters);
  assert.ok(chars.includes('欠') && chars.includes('資'));
  assert.equal(new Set(chars).size, chars.length);
  assert.ok(!chars.includes('次'));
});

test('a session summary shows the groups of missed kanji and of the kanji in missed words', () => {
  const ta = [...kanji.values()].find((card) => card.characters === '太');
  const word = { type: 'vocabulary', characters: '太い' };
  const grammar = { type: 'grammar', characters: '大' };
  const picked = groupsForMissed(groups, getSubject, [ta, word, grammar]);
  const ids = picked.map((group) => group.kanji.map((m) => m.characters).join(''));
  assert.equal(new Set(ids).size, ids.length, 'each group once');
  assert.ok(picked.length >= 1 && picked.every((group) => group.missed.has('太')));
  assert.ok(picked[0].members.every((member) => member.meaning));
  assert.deepEqual(groupsForMissed(groups, getSubject, [grammar]), []);
});
