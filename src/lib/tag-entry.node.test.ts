import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commitTagText,
  emptyTagEntry,
  nearTag,
  removeTag,
  replaceTag,
  tagEntryOf,
  tagEntryText,
  tagHint,
  typeTagText,
  type TagCount,
} from './tag-entry.ts';

const tags: TagCount[] = [
  { id: 1, name: 'japan-trip', count: 6 },
  { id: 2, name: 'office', count: 4 },
  { id: 3, name: 'reimbursable', count: 3 },
  { id: 4, name: 'gift', count: 2 },
  { id: 5, name: 'Dhaka', count: 1 },
];

test('a comma makes a chip of the text before it, and keeps the text after it', () => {
  assert.deepEqual(typeTagText(emptyTagEntry, 'ramen', tags), { names: [], text: 'ramen' });
  assert.deepEqual(typeTagText(emptyTagEntry, 'ramen,', tags), { names: ['ramen'], text: '' });
  assert.deepEqual(typeTagText(emptyTagEntry, 'Japan trip, ramen, gi', tags), {
    names: ['Japan trip', 'ramen'],
    text: 'gi',
  });
  assert.deepEqual(typeTagText(emptyTagEntry, ' , #food ,', tags), { names: ['food'], text: '' });
});

test('Enter makes a chip of the text', () => {
  assert.deepEqual(commitTagText({ names: ['gift'], text: ' ramen ' }, tags), {
    names: ['gift', 'ramen'],
    text: '',
  });
  assert.deepEqual(commitTagText({ names: ['gift'], text: '  ' }, tags), {
    names: ['gift'],
    text: '',
  });
});

test('a name that differs only in case uses the existing tag and its spelling', () => {
  assert.deepEqual(typeTagText(emptyTagEntry, 'OFFICE,dhaka,', tags).names, ['office', 'Dhaka']);
  assert.deepEqual(
    typeTagText({ names: ['office'], text: '' }, 'Office,', tags),
    { names: ['office'], text: '' },
    'no second chip for the same tag',
  );
});

test('a chip can be removed or replaced', () => {
  const entry = { names: ['gift', 'Japan trip', 'ramen'], text: 'x' };
  assert.deepEqual(removeTag(entry, 1), { names: ['gift', 'ramen'], text: 'x' });
  assert.deepEqual(replaceTag(entry, 1, 'japan-trip').names, ['gift', 'japan-trip', 'ramen']);
  assert.deepEqual(
    replaceTag({ names: ['japan-trip', 'Japan trip'], text: '' }, 1, 'japan-trip').names,
    ['japan-trip'],
    'no second chip for the same tag',
  );
});

test('the text of the entry for the save code has the chips and the typed text', () => {
  assert.equal(tagEntryText({ names: ['gift', 'ramen'], text: '' }), 'gift, ramen');
  assert.equal(tagEntryText({ names: ['gift'], text: ' #sushi ' }), 'gift, sushi');
  assert.equal(tagEntryText({ names: ['gift'], text: 'GIFT' }), 'gift');
  assert.equal(tagEntryText(emptyTagEntry), '');
  assert.deepEqual(tagEntryOf('gift, ramen'), { names: ['gift', 'ramen'], text: '' });
  assert.deepEqual(tagEntryOf(''), emptyTagEntry);
});

test('a near match has the same letters and digits, or at most 2 typing errors', () => {
  assert.equal(nearTag('Japan trip', tags)?.name, 'japan-trip');
  assert.equal(nearTag('JAPAN_TRIP', tags)?.name, 'japan-trip');
  assert.equal(nearTag('ofice', tags)?.name, 'office');
  assert.equal(nearTag('offfice', tags)?.name, 'office');
  assert.equal(nearTag('oxxice', tags)?.name, 'office');
  assert.equal(nearTag('oxxxce', tags), undefined, '3 typing errors');
  assert.equal(nearTag('gft', tags), undefined, 'a name of 3 letters needs the same letters');
  assert.equal(nearTag('Ramen', tags), undefined);
  assert.equal(nearTag('--', tags), undefined);
});

test('a near match keeps the letters and vowel signs of other scripts', () => {
  const bangla = [
    { id: 6, name: 'ঢাকা-ট্রিপ', count: 1 },
    { id: 7, name: 'কা', count: 1 },
  ];
  assert.equal(nearTag('ঢাকা ট্রিপ', bangla)?.name, 'ঢাকা-ট্রিপ');
  assert.equal(nearTag('কি', bangla), undefined, 'another vowel sign makes another word');
});

test('the closest near match wins', () => {
  const near = [
    { id: 8, name: 'offices', count: 9 },
    { id: 9, name: 'office', count: 1 },
  ];
  assert.equal(nearTag('ofice', near)?.name, 'office');
});

test('with an empty field, the row shows the 3 most used tags that are not chips', () => {
  assert.deepEqual(tagHint(emptyTagEntry, tags), {
    kind: 'tags',
    tags: tags.slice(0, 3),
  });
  assert.deepEqual(tagHint({ names: ['office'], text: '' }, tags), {
    kind: 'tags',
    tags: [tags[0], tags[2], tags[3]],
  });
});

test('while you type, the row shows the tags that match', () => {
  assert.deepEqual(tagHint({ names: [], text: 'I' }, tags), {
    kind: 'tags',
    tags: [tags[0], tags[1], tags[2]],
  });
  assert.deepEqual(tagHint({ names: [], text: '#gi' }, tags), { kind: 'tags', tags: [tags[3]] });
});

test('when no tag matches, the row says that Enter adds a new tag, or offers a near match', () => {
  assert.deepEqual(tagHint({ names: [], text: 'Ramen' }, tags), { kind: 'new', name: 'Ramen' });
  assert.deepEqual(tagHint({ names: [], text: 'ofice' }, tags), {
    kind: 'nearMatch',
    tag: tags[1],
  });
  assert.deepEqual(
    tagHint({ names: ['office'], text: 'ofice' }, tags),
    { kind: 'new', name: 'ofice' },
    'not a tag that is already a chip',
  );
});

test('with an empty field, a new chip that is near a tag gets a fix', () => {
  assert.deepEqual(tagHint({ names: ['gift', 'Japan trip'], text: '' }, tags), {
    kind: 'fix',
    index: 1,
    name: 'Japan trip',
    tag: tags[0],
  });
  assert.deepEqual(
    tagHint({ names: ['Japan trip'], text: 'r' }, tags),
    { kind: 'tags', tags: [tags[0], tags[2]] },
    'not while you type',
  );
  assert.equal(tagHint({ names: ['Ramen'], text: '' }, tags).kind, 'tags', 'a real new tag');
});
