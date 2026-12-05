"""Exam-style questions for the grammar cards, in the two JLPT N3 formats.

Fill in the blank (文法形式の判断): the sentence with the grammar form taken
out and four forms to choose from. The gaps and wrong choices are written by
hand in sources/grammar_exam.json, since a wrong choice has to be wrong in that
particular sentence.

Sentence order (文の組み立て, the ★ question): four consecutive pieces of the
sentence, shuffled, to be put back in order; the answer is the piece that goes
in the third slot, marked ★. The pieces are cut automatically: janome splits
the sentence into words and each content word starts a new piece, taking the
particles and endings that follow it.
"""

import json
from pathlib import Path

import furigana

SRC = Path(__file__).resolve().parent / 'sources'

# Parts of speech that start a new piece. Everything else (particles,
# auxiliaries, suffixes, dependent verbs such as the いる of している) is
# glued onto the piece before it.
STARTS = {'名詞', '動詞', '形容詞', '副詞', '連体詞', '接続詞', '感動詞', '接頭詞'}
# Dependent forms that stay attached even though their main class starts one.
ATTACHED = {('名詞', '接尾'), ('動詞', '非自立'), ('動詞', '接尾'),
            ('形容詞', '非自立'), ('形容詞', '接尾'), ('名詞', '特殊')}
PIECES = 4
STAR = 2  # zero-based: the third slot, as on the exam
END = '。！？!?」'


def load_blanks():
    path = SRC / 'grammar_exam.json'
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding='utf-8'))
    return {key: value for key, value in data.items() if not key.startswith('_')}


def blank_question(example, entry, where):
    """{'answer', 'wrong'} for one sentence, or None when it has no entry.

    Stops the build on an entry that cannot work: a gap missing from the
    sentence or found twice, or wrong choices that repeat or include the
    answer.
    """
    if not entry:
        return None
    gap, *wrong = entry
    count = example['ja'].count(gap)
    if count != 1:
        raise SystemExit(f'grammar_exam.json {where}: {gap!r} occurs {count} times in {example["ja"]}')
    if len(wrong) != 3 or len(set(wrong)) != 3 or gap in wrong:
        raise SystemExit(f'grammar_exam.json {where}: need three different wrong choices, got {wrong}')
    return {'answer': gap, 'wrong': wrong}


def _units(sentence, gap):
    """(text, starts_piece) per token, split where the grammar gap begins.

    The gap always opens a piece of its own, so the puzzle is about where the
    grammar goes. Its last token runs on into the particles after it, which
    the exam also keeps together (〜っぱなしで, not 〜っぱなし + で).
    """
    gap_at = sentence.find(gap) if gap else -1
    gap_end = gap_at + len(gap) if gap_at != -1 else -1
    units = []
    offset = 0
    previous_prefix = False
    for token in furigana.get_tokenizer().tokenize(sentence):
        surface = token.surface
        begin, end = offset, offset + len(surface)
        offset = end
        pos = token.part_of_speech.split(',')
        major, minor = pos[0], pos[1]
        starts = (
            major in STARTS
            and (major, minor) not in ATTACHED
            and not previous_prefix
        )
        previous_prefix = major == '接頭詞'
        if gap_at != -1 and begin < gap_at < end:
            # The gap starts inside this token: cut the token there.
            cut = gap_at - begin
            units.append((surface[:cut], starts))
            units.append((surface[cut:], True))
            continue
        if begin == gap_at:
            starts = True
        elif gap_at < begin < gap_end:
            starts = False  # inside the gap: one piece
        units.append((surface, starts))
    return units


def chunks(sentence, gap=None):
    """The sentence cut into pieces, each a content word plus what follows."""
    pieces = []
    for text, starts in _units(sentence, gap):
        if starts or not pieces:
            pieces.append(text)
        else:
            pieces[-1] += text
    return pieces


def order_question(sentence, gap):
    """A ★ question built around the grammar gap, or None if too short.

    Returns the text before and after the four pieces, the pieces in their
    right order, and which of them is the ★ answer.
    """
    pieces = chunks(sentence, gap)
    # Final punctuation stays outside the puzzle.
    tail = ''
    while pieces and all(ch in END for ch in pieces[-1]):
        tail = pieces.pop() + tail
    if pieces:
        last = pieces[-1].rstrip(END)
        tail = pieces[-1][len(last):] + tail
        pieces[-1] = last
    if len(pieces) < PIECES:
        return None

    # Centre the window on the piece holding the start of the grammar gap so
    # the question is about the grammar, not word order elsewhere.
    position = sentence.find(gap) if gap else -1
    target, offset = 0, 0
    for index, piece in enumerate(pieces):
        if position != -1 and offset <= position < offset + len(piece):
            target = index
            break
        offset += len(piece)
    start = max(0, min(target - 1, len(pieces) - PIECES))
    window = pieces[start:start + PIECES]
    if len(set(window)) < PIECES:
        return None
    # A piece that is only punctuation is not a fair piece.
    if any(not piece.strip('、。') for piece in window):
        return None
    return {
        'before': ''.join(pieces[:start]),
        'pieces': window,
        'after': ''.join(pieces[start + PIECES:]) + tail,
        'star': STAR,
    }
