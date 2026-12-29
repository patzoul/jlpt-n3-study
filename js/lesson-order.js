// The order new cards are taught in.
//
// Kanji come first, whatever words are still waiting: the next level opens
// once they reach Guru, so the sooner they start the sooner it does.
//
// Words follow, the most used first, except that easy, medium and hard ones
// take turns. Frequency has the upper hand: a turn may only skip ahead to a
// word that is among the next few by frequency.
//
// Grammar is slipped in at the rate it has in the deck.

/** How far down the frequency order a turn may look for its difficulty. */
export const WINDOW = 15;

const BANDS = 3;

function byLevel(a, b) {
  return a.level - b.level;
}

/**
 * Words by frequency, with easy, medium and hard ones taking turns. The bands
 * are thirds of the words waiting, so there is a mix at every level, although
 * the kanji of early levels are the simpler ones.
 *
 * @param {Array} words unstarted words that are unlocked
 * @param {number} turn whose turn it is, so that short lessons do not all
 *   begin with an easy word: the number of words started so far
 */
export function mixWords(words, turn = 0) {
  // Equally hard words share a band.
  const ranks = words.map((word) => word.difficulty ?? 0).sort((a, b) => a - b);
  const band = new Map(words.map((word) => [
    word, Math.floor((ranks.indexOf(word.difficulty ?? 0) * BANDS) / words.length),
  ]));

  // An older cached deck has no zipf values; its words keep the deck's order.
  const waiting = [...words].sort((a, b) => (b.zipf ?? 0) - (a.zipf ?? 0));
  const order = [];
  while (waiting.length) {
    const wanted = (turn + order.length) % BANDS;
    const found = waiting.slice(0, WINDOW).findIndex((word) => band.get(word) === wanted);
    order.push(...waiting.splice(Math.max(0, found), 1));
  }
  return order;
}

/**
 * Every card that can be started, in the order to teach it.
 *
 * @param {Array} waiting unstarted cards that are unlocked
 * @param {Array} subjects the whole deck
 * @param {Map} progressById
 */
export function lessonPlan(waiting, subjects, progressById) {
  const ofType = (type) => waiting.filter((subject) => subject.type === type);
  const total = { vocabulary: 0, grammar: 0 };
  const started = { vocabulary: 0, grammar: 0 };
  subjects.forEach(({ id, type }) => {
    if (!(type in total)) return;
    total[type] += 1;
    if (progressById.has(id)) started[type] += 1;
  });

  const words = mixWords(ofType('vocabulary'), started.vocabulary);
  const grammar = ofType('grammar').sort(byLevel);
  const plan = ofType('kanji').sort(byLevel);

  // Grammar is due when it lags its share of the words started. Someone far
  // behind on it gets every other card, not a run of nothing else.
  const wordsPerGrammar = total.vocabulary / total.grammar;
  let afterGrammar = false;
  while (words.length || grammar.length) {
    const due = started.vocabulary >= (started.grammar + 1) * wordsPerGrammar;
    const type = grammar.length && (!words.length || (due && !afterGrammar))
      ? 'grammar' : 'vocabulary';
    plan.push(type === 'grammar' ? grammar.shift() : words.shift());
    started[type] += 1;
    afterGrammar = type === 'grammar';
  }
  return plan;
}
