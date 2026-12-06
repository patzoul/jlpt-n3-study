// Exam-style practice: questions in the formats of the JLPT N3 paper, built
// from the decks. Pure logic, no DOM, so it can be tested under Node.
//
//   blank       文法形式の判断  pick the grammar form that fills the gap
//   order       文の組み立て    put four pieces in order; which goes in ★?
//   reading     漢字読み        pick the reading of the underlined word
//   spelling    表記            pick the kanji for the underlined kana
//   context     文脈規定        pick the word that fits the gap
//   paraphrase  言い換え類義    pick the word closest in meaning
//   usage       用法            pick the sentence that uses the word rightly
//
// The grammar questions and the wrong spellings come ready-made in the decks
// (see content/exam.py). The rest are made here. Wrong readings are the right
// one with the slips the exam tests (a long vowel, a small っ, dakuten, ん) put
// in or taken out. Wrong words are N3 words of the same part of speech that
// share no meaning with the answer, so only one choice can be right.

export const KINDS = {
  blank: { label: 'Grammar: fill the gap', exam: '文法形式の判断', section: 'grammar' },
  order: { label: 'Grammar: sentence order ★', exam: '文の組み立て', section: 'grammar' },
  reading: { label: 'Vocabulary: kanji reading', exam: '漢字読み', section: 'vocabulary' },
  spelling: { label: 'Vocabulary: kanji spelling', exam: '表記', section: 'vocabulary' },
  context: { label: 'Vocabulary: word in context', exam: '文脈規定', section: 'vocabulary' },
  paraphrase: { label: 'Vocabulary: closest meaning', exam: '言い換え類義', section: 'vocabulary' },
  usage: { label: 'Vocabulary: correct usage', exam: '用法', section: 'vocabulary' },
};

export const ROUND = 10;

const USAGE_POS = new Set(['noun', 'suru-noun', 'verb', 'i-adj', 'na-adj']);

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

/** Where the word sits in its sentence: [example, start, end], or null. */
function placeOf(subject) {
  const at = subject.exam && subject.exam.at;
  if (at) {
    const example = subject.examples[at[0]];
    return example ? { example, index: at[0], start: at[1], end: at[1] + subject.characters.length } : null;
  }
  // Decks built before the exam data: fall back to a plain search.
  const index = (subject.examples || []).findIndex((e) => e.ja && e.ja.includes(subject.characters));
  if (index === -1) return null;
  const example = subject.examples[index];
  const start = example.ja.indexOf(subject.characters);
  return { example, index, start, end: start + subject.characters.length };
}

const meaningsOf = (subject) => (subject.deckMeanings || subject.meanings || [])
  .map((m) => m.toLowerCase().trim());

/** True when two words share an English gloss: then both could be right. */
function overlap(a, b) {
  const mine = new Set(meaningsOf(a));
  return meaningsOf(b).some((m) => mine.has(m));
}

function posOf(subject) {
  return (subject.exam && subject.exam.pos) || 'noun';
}

/** Vocabulary cards that can make a question of this kind. */
function vocabCandidates(subjects, kind) {
  const out = [];
  subjects.forEach((subject) => {
    if (subject.type !== 'vocabulary') return;
    const multiple = (subject.readings || [subject.reading]).length !== 1;
    if (kind === 'reading' && (!KANJI.test(subject.characters) || multiple)) return;
    if (kind === 'spelling' && !(subject.exam && subject.exam.spelling)) return;
    if (kind === 'paraphrase' && !(subject.exam && subject.exam.synonyms)) return;
    if (kind === 'context' && posOf(subject) === 'other') return;
    // Swapped into another sentence, an adverb or conjunction often still
    // reads fine (たしか, つまり), so the usage question would have two right
    // answers. Content words are far more fussy about where they go.
    if (kind === 'usage' && !USAGE_POS.has(posOf(subject))) return;
    const place = placeOf(subject);
    if (!place) return;
    out.push({ subject, ...place });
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

/**
 * Three words that can stand in a wrong choice: the same part of speech as
 * the answer, near it in length, and sharing no meaning with it or with
 * anything else that would make the choice right.
 */
function wrongWords(answer, others, deck, rng, avoid = []) {
  const pos = posOf(answer);
  const length = answer.characters.length;
  const bad = [answer, ...avoid];
  const fits = deck.filter((s) => (
    s.type === 'vocabulary'
    && posOf(s) === pos
    && !bad.some((b) => b.characters === s.characters || overlap(b, s))
    && !others.includes(s.characters)
  ));
  const near = fits.filter((s) => Math.abs(s.characters.length - length) <= 1);
  const pool = shuffle(near.length >= 3 ? near : fits, rng);
  const picked = [];
  for (const s of pool) {
    if (!picked.some((p) => p.characters === s.characters)) picked.push(s);
    if (picked.length === 3) break;
  }
  return picked;
}

function makeQuestion(kind, candidate, rng, context) {
  const { subject, example, index } = candidate;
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

  const word = subject.characters;
  const region = { start: candidate.start, end: candidate.end, word, reading: subject.reading };
  if (kind === 'reading') {
    const answer = subject.reading;
    const taken = context.readings.get(word) || new Set([answer]);
    const wrong = wrongReadings(answer, taken, rng);
    if (wrong.length < 3) return null;
    return { ...base, ...region, answer, choices: shuffle([answer, ...wrong], rng) };
  }
  if (kind === 'spelling') {
    return { ...base, ...region, answer: word, choices: shuffle([word, ...subject.exam.spelling], rng) };
  }
  if (kind === 'context') {
    const wrong = wrongWords(subject, [], context.deck, rng);
    if (wrong.length < 3) return null;
    return { ...base, ...region, answer: word, choices: shuffle([word, ...wrong.map((s) => s.characters)], rng) };
  }
  if (kind === 'paraphrase') {
    const partners = subject.exam.synonyms
      .map((w) => context.byWord.get(w))
      .filter(Boolean);
    if (!partners.length) return null;
    const partner = partners[Math.floor(rng() * partners.length)];
    const wrong = wrongWords(subject, [word], context.deck, rng, partners);
    if (wrong.length < 3) return null;
    return {
      ...base, ...region, partner: partner.characters, answer: partner.characters,
      choices: shuffle([partner.characters, ...wrong.map((s) => s.characters)], rng),
    };
  }
  // usage: the word's own sentence, and three sentences written for other
  // words of the same kind with this word put in their place.
  const right = example.ja;
  const wrong = [];
  const synonyms = (subject.exam && subject.exam.synonyms) || [];
  for (const other of shuffle(context.byPos.get(posOf(subject)) || [], rng)) {
    if (other.characters === word || overlap(subject, other) || synonyms.includes(other.characters)) continue;
    const place = placeOf(other);
    if (!place || place.example.ja.includes(word)) continue;
    const ja = place.example.ja;
    const sentence = ja.slice(0, place.start) + word + ja.slice(place.end);
    if (sentence !== right && !wrong.includes(sentence)) wrong.push(sentence);
    if (wrong.length === 3) break;
  }
  if (wrong.length < 3) return null;
  return { ...base, word, reading: subject.reading, answer: right, choices: shuffle([right, ...wrong], rng) };
}

function candidatesFor(subjects, kind) {
  return KINDS[kind].section === 'grammar'
    ? grammarQuestions(subjects, kind)
    : vocabCandidates(subjects, kind);
}

/**
 * A round of exam questions.
 *
 * @param {object[]} subjects the cards to draw from
 * @param {string} kind one of KINDS
 * @param {object} [options] count (default ROUND), rng (default Math.random),
 *   and all, the whole deck, which supplies wrong choices
 * @returns {object[]} questions, each with choices and the right answer
 */
export function buildRound(subjects, kind, { count = ROUND, rng = Math.random, all = subjects } = {}) {
  const deck = all.filter((s) => s.type === 'vocabulary');
  const byPos = new Map();
  deck.forEach((s) => {
    const list = byPos.get(posOf(s)) || [];
    list.push(s);
    byPos.set(posOf(s), list);
  });
  const context = {
    deck,
    byPos,
    byWord: new Map(deck.map((s) => [s.characters, s])),
    readings: readingsOf(all),
  };
  const questions = [];
  for (const candidate of shuffle(candidatesFor(subjects, kind), rng)) {
    const question = makeQuestion(kind, candidate, rng, context);
    if (question) questions.push(question);
    if (questions.length === count) break;
  }
  return questions;
}

/** How many questions of a kind the given cards can make. */
export function available(subjects, kind) {
  return candidatesFor(subjects, kind).length;
}
