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
export function filterGroups(groups, getSubject, { level = 'all', query = '' } = {}) {
  const needle = query.trim().toLowerCase();
  return groups
    .map((group, index) => {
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
    })
    .filter((group) => level === 'all' || group.levels.includes(Number(level)))
    .filter((group) => !needle || group.members.some((member) =>
      query.includes(member.characters)
      || (member.meaning || '').toLowerCase().includes(needle)
      || (member.reading || '').includes(query)))
    .sort((a, b) => a.first - b.first || a.index - b.index);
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

export function similarGroupsHtml(groups, { progressOf, stageLabel }) {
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
          return `<button type="button" class="similar-kanji ${member.subject ? '' : 'outside'}"
                    ${member.subject ? `data-subject="${escapeHtml(member.subject.id)}"` : 'disabled'}>
              <span class="similar-glyph jp">${escapeHtml(member.characters)}</span>
              <span class="similar-meaning">${escapeHtml(member.meaning)}</span>
              <span class="similar-reading jp">${escapeHtml(member.reading)}</span>
              ${chip}
            </button>`;
        }).join('')}
      </div>
      <p class="similar-note">${escapeHtml(group.note)}</p>
    </article>`).join('')}</div>`;
}
