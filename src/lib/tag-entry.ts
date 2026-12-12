// The rules of the tag field, which shows each tag as a chip.

/** A tag and the count of its Transactions. */
export type TagCount = { id: number; name: string; count: number };

/** The chips of the tag field and the text after them. */
export type TagEntry = { names: string[]; text: string };

export const emptyTagEntry: TagEntry = { names: [], text: '' };

/** A typed name without spaces at its ends and without a leading "#". */
const cleanName = (text: string) => text.trim().replace(/^#+/, '').trim();
const key = (name: string) => name.toLocaleLowerCase();

function existingTag(name: string, tags: readonly TagCount[]) {
  return tags.find((tag) => key(tag.name) === key(name));
}

/** Adds a chip for each name. An existing tag keeps its spelling, and no tag gets two chips. */
function addNames(names: string[], parts: string[], tags: readonly TagCount[]) {
  const next = [...names];
  for (const part of parts) {
    const typed = cleanName(part);
    if (!typed) continue;
    const name = existingTag(typed, tags)?.name ?? typed;
    if (!next.some((chip) => key(chip) === key(name))) next.push(name);
  }
  return next;
}

/** The entry after a change of the text: each comma makes a chip of the text before it. */
export function typeTagText(entry: TagEntry, text: string, tags: readonly TagCount[]): TagEntry {
  if (!text.includes(',')) return { ...entry, text };
  const parts = text.split(',');
  const rest = parts.pop()!;
  return { names: addNames(entry.names, parts, tags), text: rest.trimStart() };
}

/** The entry after Enter: the text becomes a chip. */
export function commitTagText(entry: TagEntry, tags: readonly TagCount[]): TagEntry {
  return { names: addNames(entry.names, [entry.text], tags), text: '' };
}

export function removeTag(entry: TagEntry, index: number): TagEntry {
  return { ...entry, names: entry.names.filter((_, at) => at !== index) };
}

/** Puts `name` in the place of the chip at `index`, or removes that chip if `name` is a chip. */
export function replaceTag(entry: TagEntry, index: number, name: string): TagEntry {
  if (entry.names.some((chip, at) => at !== index && key(chip) === key(name)))
    return removeTag(entry, index);
  return { ...entry, names: entry.names.map((chip, at) => (at === index ? name : chip)) };
}

/** The tags as comma-separated text for the save code: the chips, then the typed text. */
export function tagEntryText(entry: TagEntry): string {
  return addNames(entry.names, [entry.text], []).join(', ');
}

/** The entry for tags that are saved as comma-separated text. */
export function tagEntryOf(text: string): TagEntry {
  return { names: addNames([], text.split(','), []), text: '' };
}

/** The letters, marks and digits of a name, in lower case. Bengali vowel signs are marks. */
const letters = (name: string) => key(name).replace(/[^\p{L}\p{M}\p{N}]/gu, '');

function editDistance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length];
}

/** Names this long or longer can have typing errors and still be a near match. */
const minLettersForErrors = 4;
const maxTypingErrors = 2;

/**
 * An existing tag that is nearly the same as `name`: the same letters and digits when you
 * ignore case, spaces and punctuation, or at most 2 typing errors for a name of 4 or more
 * letters. The closest tag wins, then the most used.
 */
export function nearTag(name: string, tags: readonly TagCount[]): TagCount | undefined {
  const typed = letters(name);
  if (!typed) return undefined;
  const ranked = tags
    .map((tag) => ({ tag, distance: editDistance(letters(tag.name), typed) }))
    .filter(
      ({ distance }) =>
        distance === 0 || (typed.length >= minLettersForErrors && distance <= maxTypingErrors),
    );
  return ranked.reduce<(typeof ranked)[number] | undefined>(
    (best, item) => (!best || item.distance < best.distance ? item : best),
    undefined,
  )?.tag;
}

/** The row under the tag field shows at most this many tags. */
const suggestedTags = 3;

/** What the row under the tag field shows. */
export type TagHint =
  | { kind: 'tags'; tags: TagCount[] }
  | { kind: 'new'; name: string }
  | { kind: 'nearMatch'; tag: TagCount }
  | { kind: 'fix'; index: number; name: string; tag: TagCount };

/**
 * With an empty field, the most used tags, or a fix for a new chip that is near a tag. While
 * you type, the tags that match, or else a near match, or else a note that Enter adds a new
 * tag. `tags` is in the order of use, most used first.
 */
export function tagHint(entry: TagEntry, tags: readonly TagCount[]): TagHint {
  const typed = cleanName(entry.text);
  const taken = new Set(entry.names.map(key));
  if (!typed) {
    for (const [index, name] of entry.names.entries()) {
      const tag = existingTag(name, tags) ? undefined : nearTag(name, tags);
      if (tag) return { kind: 'fix', index, name, tag };
    }
  }
  const free = tags.filter((tag) => !taken.has(key(tag.name)));
  const matches = free.filter((tag) => key(tag.name).includes(key(typed)));
  if (typed && !matches.length) {
    const tag = nearTag(typed, free);
    return tag ? { kind: 'nearMatch', tag } : { kind: 'new', name: typed };
  }
  return { kind: 'tags', tags: matches.slice(0, suggestedTags) };
}

/** True when `name` is not an existing tag, so that the save creates it. */
export const isNewTag = (name: string, tags: readonly TagCount[]) => !existingTag(name, tags);
