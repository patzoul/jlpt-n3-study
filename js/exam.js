// Exam-style practice: questions in the formats of the JLPT N3 paper, built
// from the decks. Pure logic, no DOM, so it can be tested under Node.
//
//   blank    文法形式の判断  pick the grammar form that fills the gap
//   order    文の組み立て    put four pieces in order; which goes in ★?
//   reading  漢字読み        pick the reading of the underlined word
//
// The blank and order questions come ready-made in grammar.json (see
// content/exam.py). Reading questions are made here: the wrong readings are
// the right one with the slips the exam itself tests (a long vowel, a small っ,
// dakuten, ん) put in or taken out.

export const KINDS = {
  blank: { label: 'Grammar: fill the gap', exam: '文法形式の判断' },
  order: { label: 'Grammar: sentence order ★', exam: '文の組み立て' },
  reading: { label: 'Vocabulary: kanji reading', exam: '漢字読み' },
};

export const ROUND = 10;

const KANJI = /[㐀-鿿々]/;

function shuffle(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ----------------------------------------------------------- wrong readings

const DAKUTEN = {
  か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご',
  さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ',
  た: 'だ', ち: 'ぢ', つ: 'づ', て: 'で', と: 'ど',
  は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ',
};
const VOICED = Object.fromEntries(Object.entries(DAKUTEN).map(([a, b]) => [b, a]));
const SEMI = { は: 'ぱ', ひ: 'ぴ', ふ: 'ぷ', へ: 'ぺ', ほ: 'ぽ' };
const UNSEMI = Object.fromEntries(Object.entries(SEMI).map(([a, b]) => [b, a]));
// Kana a small っ can sit in front of (unvoiced k, s, t, p).
const GEMINATES = new Set('かきくけこさしすせそたちつてとぱぴぷぺぽ');
const O_ROW = new Set('おこごそぞとどのほぼぽもよろょ');
const U_ROW = new Set('くぐすずつづぬふぶぷむゆるゅ');
const E_ROW = new Set('えけげせぜてでねへべぺめれ');
const SMALL = new Set('ゃゅょぁぃぅぇぉっ');
const VOWELS = new Set('あいうえお');
// Spellings Japanese never has; a choice like that gives itself away.
const BAD = /^[ゃゅょぁぃぅぇぉっんー]|っ$|[んっう]っ|っ[あいうえおなにぬねのまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼ]|ん[あいうえおんゃゅょ]|うう|いい$/;

// The slips the exam tests, most common first; see misreadings().
export const SLIPS = ['long', 'sokuon', 'voicing', 'n', 'youon'];

/**
 * Plausible misreadings of a word, grouped by the slip that makes them:
 * a long vowel added or dropped (こう / こ), a small っ added or dropped,
 * voicing changed (か / が, は / ぱ), ん added or dropped, ゃゅょ written full
 * size or the other way round.
 */
export function misreadingsBySlip(reading) {
  const chars = [...reading];
  const groups = Object.fromEntries(SLIPS.map((slip) => [slip, new Set()]));
  const put = (slip, list) => groups[slip].add(list.join(''));
  const swap = (i, ch) => [...chars.slice(0, i), ch, ...chars.slice(i + 1)];
  const drop = (i) => [...chars.slice(0, i), ...chars.slice(i + 1)];
  const insert = (i, ch) => [...chars.slice(0, i), ch, ...chars.slice(i)];

  chars.forEach((ch, i) => {
    const next = chars[i + 1] || '';
    if (DAKUTEN[ch]) put('voicing', swap(i, DAKUTEN[ch]));
    if (VOICED[ch]) put('voicing', swap(i, VOICED[ch]));
    if (SEMI[ch]) put('voicing', swap(i, SEMI[ch]));
    if (UNSEMI[ch]) put('voicing', swap(i, UNSEMI[ch]));

    if (ch === 'っ') put('sokuon', drop(i));
    if (i > 0 && GEMINATES.has(ch) && !SMALL.has(chars[i - 1]) && chars[i - 1] !== 'ん') {
      put('sokuon', insert(i, 'っ'));
    }

    if ((O_ROW.has(ch) || U_ROW.has(ch)) && next === 'う') put('long', drop(i + 1));
    // Not at the very end (ふくう reads as a different word ending), and
    // not before ん (しんぶうん is no spelling at all).
    if ((O_ROW.has(ch) || U_ROW.has(ch)) && next && next !== 'う' && next !== 'ん'
        && !SMALL.has(next) && !VOWELS.has(next)) {
      put('long', insert(i + 1, 'う'));
    }
    if (E_ROW.has(ch) && next === 'い') put('long', drop(i + 1));

    if (ch === 'ん') put('n', drop(i));
    // Not after a vowel kana (びょうんどう): ん follows a syllable, not a long vowel.
    if (next && ch !== 'ん' && !VOWELS.has(ch) && next !== 'ん' && !SMALL.has(next)
        && !VOWELS.has(next)) {
      put('n', insert(i + 1, 'ん'));
    }

    const big = { ゃ: 'や', ゅ: 'ゆ', ょ: 'よ' };
    const small = { や: 'ゃ', ゆ: 'ゅ', よ: 'ょ' };
    if (big[ch]) put('youon', swap(i, big[ch]));
    if (small[ch] && i > 0 && 'きぎしじちにひびぴみり'.includes(chars[i - 1])) {
      put('youon', swap(i, small[ch]));
    }
  });

  const out = {};
  SLIPS.forEach((slip) => {
    out[slip] = [...groups[slip]].filter((r) => r !== reading && r.length >= 2 && !BAD.test(r));
  });
  return out;
}

/** Every plausible misreading of a word, in one list. */
export function misreadings(reading) {
  const groups = misreadingsBySlip(reading);
  return [...new Set(SLIPS.flatMap((slip) => groups[slip]))];
}

/**
 * Three wrong readings, each from a different slip where possible and the
 * common slips first, so a question tests the long vowel or the small っ
 * rather than an ん the exam rarely asks about.
 */
export function wrongReadings(reading, taken, rng = Math.random) {
  const groups = misreadingsBySlip(reading);
  const usable = (list) => shuffle(list.filter((r) => !taken.has(r)), rng);
  const pools = SLIPS.map((slip) => usable(groups[slip]));
  const picked = [];
  // First pass: one from each slip, in order of how often the exam uses it.
  pools.forEach((pool) => {
    if (picked.length < 3 && pool.length) picked.push(pool.shift());
  });
  // Then top up from whatever is left, still in that order.
  pools.forEach((pool) => {
    while (picked.length < 3 && pool.length) picked.push(pool.shift());
  });
  return picked;
}

// ---------------------------------------------------------------- questions

/** Grammar sentences that carry a question of this kind. */
function grammarQuestions(subjects, kind) {
  const out = [];
  subjects.forEach((subject) => {
    if (subject.type !== 'grammar') return;
    (subject.examples || []).forEach((example, index) => {
      if (example[kind]) out.push({ subject, example, index });
    });
  });
  return out;
}

/** Vocabulary cards whose sentence shows the word as written, with kanji. */
function readingCandidates(subjects) {
  const out = [];
  subjects.forEach((subject) => {
    if (subject.type !== 'vocabulary') return;
    if (!KANJI.test(subject.characters)) return;
    // A word with two readings has two right answers; leave it out.
    if ((subject.readings || [subject.reading]).length !== 1) return;
    const example = (subject.examples || []).find((e) => e.ja && e.ja.includes(subject.characters));
    if (!example) return;
    out.push({ subject, example, index: subject.examples.indexOf(example) });
  });
  return out;
}

/** Every reading any card writes this way, so no "wrong" choice is right. */
function readingsOf(subjects) {
  const map = new Map();
  subjects.forEach((subject) => {
    if (subject.type !== 'vocabulary') return;
    const known = map.get(subject.characters) || new Set();
    (subject.readings || [subject.reading]).forEach((r) => known.add(r));
    map.set(subject.characters, known);
  });
  return map;
}

function makeQuestion(kind, { subject, example, index }, rng, known) {
  const base = { kind, subjectId: subject.id, exampleIndex: index, example };
  if (kind === 'blank') {
    const { answer, wrong } = example.blank;
    return { ...base, gap: answer, answer, choices: shuffle([answer, ...wrong], rng) };
  }
  if (kind === 'order') {
    const { pieces, star, before, after } = example.order;
    return {
      ...base, before, after, slots: pieces.length, star,
      pieces, answer: pieces[star], choices: shuffle(pieces, rng),
    };
  }
  const answer = subject.reading;
  const taken = known.get(subject.characters) || new Set([answer]);
  const wrong = wrongReadings(answer, taken, rng);
  if (wrong.length < 3) return null;
  return { ...base, word: subject.characters, answer, choices: shuffle([answer, ...wrong], rng) };
}

/**
 * A round of exam questions.
 *
 * @param {object[]} subjects the cards to draw from
 * @param {string} kind one of KINDS
 * @param {object} [options] count (default ROUND) and rng (default Math.random)
 * @returns {object[]} questions, each with choices and the right answer
 */
export function buildRound(subjects, kind, { count = ROUND, rng = Math.random, all = subjects } = {}) {
  const pool = kind === 'reading' ? readingCandidates(subjects) : grammarQuestions(subjects, kind);
  const known = readingsOf(all);
  const questions = [];
  for (const candidate of shuffle(pool, rng)) {
    const question = makeQuestion(kind, candidate, rng, known);
    if (question) questions.push(question);
    if (questions.length === count) break;
  }
  return questions;
}

/** How many questions of a kind the given cards can make. */
export function available(subjects, kind) {
  return kind === 'reading'
    ? readingCandidates(subjects).length
    : grammarQuestions(subjects, kind).length;
}
