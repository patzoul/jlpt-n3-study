// Kanji that are easy to mix up, shown side by side with what sets each apart.
//
// Groups and their notes come from content/similar.json (see
// content/similar.py). The note says what sets each kanji apart. Picking the
// differences out in colour was tried and dropped: fonts squeeze a shared
// part to make room (the 王 in 主 is shorter than 王 alone), so a pixel
// comparison lit up stroke edges rather than the parts that differ.

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Groups that pass the Browse filters, in the order you meet them: by the
 * earliest level of any of their N3 kanji.
 *
 * @param {Array} groups content/similar.json
 * @param {(id: string) => object} getSubject
 */
function withMembers(group, index, getSubject) {
  const members = group.kanji.map((member) => {
    const subject = member.id ? getSubject(member.id) : null;
    return {
      ...member,
      subject,
      meaning: subject ? subject.primaryMeaning : member.meaning,
      reading: subject ? (subject.primaryReading || subject.readingsOn?.[0] || subject.readingsKun?.[0] || '') : member.reading,
    };
  });
  const levels = members.filter((m) => m.subject).map((m) => m.subject.level);
  return { ...group, members, levels, first: Math.min(...levels), index };
}

export function filterGroups(groups, getSubject, { level = 'all', query = '' } = {}) {
  const needle = query.trim().toLowerCase();
  return groups
    .map((group, index) => withMembers(group, index, getSubject))
    .filter((group) => level === 'all' || group.levels.includes(Number(level)))
    .filter((group) => !needle || group.members.some((member) =>
      query.includes(member.characters)
      || (member.meaning || '').toLowerCase().includes(needle)
      || (member.reading || '').includes(query)))
    .sort((a, b) => a.first - b.first || a.index - b.index);
}

/**
 * The look-alike groups of the cards missed in a session: a missed kanji's
 * own groups, and for a missed word, the groups of each kanji it is written
 * with. Each group comes once, in the order its card was missed, with
 * `missed` holding the characters that brought it in.
 *
 * @param {Array} groups content/similar.json
 * @param {(id: string) => object} getSubject
 * @param {Array} missedSubjects the cards answered wrongly
 */
export function groupsForMissed(groups, getSubject, missedSubjects) {
  const picked = new Map();
  missedSubjects.forEach((subject) => {
    if (subject.type !== 'kanji' && subject.type !== 'vocabulary') return;
    [...subject.characters].forEach((char) => {
      groups.forEach((group, index) => {
        if (!group.kanji.some((member) => member.characters === char)) return;
        if (!picked.has(index)) picked.set(index, { ...withMembers(group, index, getSubject), missed: new Set() });
        picked.get(index).missed.add(char);
      });
    });
  });
  return [...picked.values()];
}

/** The other kanji a kanji is grouped with, for its details panel. */
export function lookalikesOf(groups, characters) {
  const seen = new Map();
  groups.forEach((group) => {
    if (!group.kanji.some((member) => member.characters === characters)) return;
    group.kanji.forEach((member) => {
      if (member.characters !== characters && !seen.has(member.characters)) {
        seen.set(member.characters, member);
      }
    });
  });
  return [...seen.values()];
}

/**
 * `interactive: false` draws the kanji as plain tiles, for places with no
 * details panel to open. A group's `missed` characters get outlined.
 */
export function similarGroupsHtml(groups, { progressOf, stageLabel, interactive = true }) {
  if (!groups.length) {
    return '<p class="muted">No look-alike groups match these filters.</p>';
  }
  return `<div class="similar-list">${groups.map((group) => `
    <article class="similar-group">
      <div class="similar-row">
        ${group.members.map((member) => {
          const progress = member.subject ? progressOf(member.subject.id) : null;
          const chip = member.subject
            ? `<span class="chip stage-${progress ? stageLabel(progress.stage) : 'unstarted'}">L${member.subject.level}</span>`
            : `<span class="chip">${escapeHtml(member.jlpt || 'other')}</span>`;
          const classes = `similar-kanji ${member.subject ? '' : 'outside'} ${group.missed?.has(member.characters) ? 'missed' : ''}`;
          const inner = `
              <span class="similar-glyph jp">${escapeHtml(member.characters)}</span>
              <span class="similar-meaning">${escapeHtml(member.meaning)}</span>
              <span class="similar-reading jp">${escapeHtml(member.reading)}</span>
              ${chip}`;
          if (!interactive) return `<div class="${classes}">${inner}</div>`;
          return `<button type="button" class="${classes}"
                    ${member.subject ? `data-subject="${escapeHtml(member.subject.id)}"` : 'disabled'}>${inner}
            </button>`;
        }).join('')}
      </div>
      <p class="similar-note">${escapeHtml(group.note)}</p>
    </article>`).join('')}</div>`;
}
