"""Look up how often each N3 word is used, for the order lessons come in.

    pip install wordfreq janome && python content/word_frequency.py

Writes content/sources/vocab_frequency.json, { word: Zipf value }, which
build_content.py reads. It only needs running again when the word list changes;
building the decks does not need wordfreq.

The Zipf scale is logarithmic: 6 is once per thousand words, 3 once per
million, and each step is ten times as common. The counts are wordfreq's, over
Wikipedia, subtitles, news, books and the web.

A plain lookup is wrong for four kinds of word, so they are adjusted:

- Verbs and adjectives. wordfreq counts 嫌っ and 嫌わ apart from 嫌う, so the
  inflected forms are added to the dictionary form.
- Nouns that look like part of a verb. Most uses of 出 or 考え are the verbs
  出る and 考える, so a high count for one is mostly not its own.
- Rare spellings of common words, looked up by the usual spelling, from
  sources/vocab_usual_spellings.json.
- Phrases such as 少しも, which wordfreq splits up and so never counts. They
  are estimated from their rarest part: as common as it when it is rare (奨学
  is hardly used outside 奨学金), well below it when it is common.

The last two are rough: a value above 4 has the excess cut to two fifths.
"""

import json
import math
from collections import Counter
from pathlib import Path

from janome.tokenizer import Tokenizer
from wordfreq import get_frequency_dict

import build_content

SRC = Path(__file__).resolve().parent / 'sources'
INFLECTED = ('動詞', '形容詞')
DICTIONARY_ENDINGS = 'うくぐすつぬぶむるい'
UNKNOWN = 1.0


def deck_words():
    """Every word on the N3 list, as build_content.py writes it on a card."""
    corrections = json.loads((SRC / 'vocab_corrections.json').read_text(encoding='utf-8'))
    return sorted({
        word for row in build_content.load_sources()[1]
        if (word := build_content.card_text(row, corrections)[0])
    })


def parse(tokenizer, text):
    return [
        (token.surface, token.part_of_speech.split(',')[0], token.base_form)
        for token in tokenizer.tokenize(text)
    ]


def is_verb_stem(tokenizer, text):
    """Whether text is also what a verb looks like before ます: 出, 考え."""
    first = parse(tokenizer, text + 'ます')[0]
    return first[0] == text and first[1] == '動詞' and first[2] != text


def tone_down(value):
    """Cut a count that mostly belongs to other words down to a likely one."""
    return value if value <= 4 else 4 + (value - 4) * 0.4


def main():
    usual = json.loads((SRC / 'vocab_usual_spellings.json').read_text(encoding='utf-8'))
    usual.pop('_about')
    words = deck_words()
    unused = sorted(set(usual) - set(words))
    if unused:
        raise SystemExit(f'vocab_usual_spellings.json has words not on the list: {unused}')

    counts = get_frequency_dict('ja', wordlist='large')
    tokenizer = Tokenizer()

    # Only entries that start like a verb or adjective on the list can be a form
    # of one; parsing just those keeps this to a few seconds.
    targets = {usual.get(word, word).strip('～') for word in words}
    starts = {word[0] for word in targets if word[-1] in DICTIONARY_ENDINGS}
    inflections = Counter()
    for form, count in counts.items():
        if form[0] not in starts:
            continue
        tokens = parse(tokenizer, form)
        if len(tokens) == 1 and tokens[0][1] in INFLECTED and tokens[0][2] != form:
            inflections[tokens[0][2]] += count

    def zipf(text):
        count = counts.get(text, 0) + inflections.get(text, 0)
        return math.log10(count) + 9 if count else None

    result = {}
    estimated = []
    for word in words:
        text = usual.get(word, word).strip('～')
        value = zipf(text)
        if value is None:
            parts = [zipf(surface) or zipf(base) for surface, _, base in parse(tokenizer, text)]
            known = [part for part in parts if part is not None]
            value = tone_down(min(known)) if len(known) == len(parts) else UNKNOWN
            estimated.append(word)
        elif is_verb_stem(tokenizer, text):
            value = tone_down(value)
        result[word] = round(max(UNKNOWN, value), 2)

    path = SRC / 'vocab_frequency.json'
    path.write_text(json.dumps(result, ensure_ascii=False, indent=0) + '\n', encoding='utf-8')
    print(f'{len(result)} words -> {path.name}')
    print(f'{len(estimated)} estimated from their parts: {" ".join(estimated)}')


if __name__ == '__main__':
    main()
