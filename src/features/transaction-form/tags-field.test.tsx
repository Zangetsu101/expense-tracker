import { useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { fireEvent, screen, userEvent } from '@testing-library/react-native';
import { dateFromEpochDay } from '@/lib/database';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { emptyTagEntry, tagEntryText, type TagEntry } from '@/lib/tag-entry';
import { liquid, replaceAccounts } from '@/test/app-data';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { TagsField, useFormScroll } from './tags-field';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));

/** The field with its state, and the text that the save code gets. */
function Field({ initial = emptyTagEntry }: { initial?: TagEntry }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <TagsField value={value} disabled={false} onChange={setValue} />
      <Text>{`Saves: ${tagEntryText(value)}`}</Text>
    </>
  );
}

beforeEach(async () => {
  await freshDatabase();
  const [cash] = await replaceAccounts(liquid('Cash'));
  const uses: [string, number][] = [
    ['japan-trip', 4],
    ['office', 3],
    ['reimbursable', 2],
    ['gift', 1],
  ];
  for (const [tag, count] of uses)
    for (let index = 0; index < count; index++)
      await addQuickTransaction(
        {
          type: 'EXPENSE',
          amountMinor: 100,
          accountId: cash,
          categoryId: null,
          date: dateFromEpochDay(20400),
          note: null,
        },
        tag,
      );
});

const input = () => screen.getByLabelText('Add a tag');
const chips = () =>
  screen
    .queryAllByRole('button', { name: /^Remove / })
    .map((chip) => chip.props.accessibilityLabel);
const suggestions = () =>
  screen.queryAllByRole('button', { name: /^#/ }).map((chip) => chip.props.accessibilityLabel);

async function open(initial?: TagEntry) {
  const user = userEvent.setup();
  await renderWithQueries(<Field initial={initial} />);
  await screen.findByRole('button', { name: '#japan-trip' });
  return user;
}

test('an empty field shows the 3 most used tags, and a tap on one adds its chip', async () => {
  const user = await open();
  expect(suggestions()).toEqual(['#japan-trip', '#office', '#reimbursable']);

  await user.press(screen.getByRole('button', { name: '#office' }));
  expect(chips()).toEqual(['Remove office']);
  expect(suggestions()).toEqual(['#japan-trip', '#reimbursable', '#gift']);
  expect(screen.getByText('Saves: office')).toBeOnTheScreen();
});

test('a comma or Enter makes a chip, and a name in another case uses the existing tag', async () => {
  const user = await open();
  await user.type(input(), 'OFFICE, Ramen,');
  expect(chips()).toEqual(['Remove office', 'Remove Ramen']);
  expect(input()).toHaveDisplayValue('');

  await user.type(input(), 'sushi');
  expect(screen.getByText('Saves: office, Ramen, sushi')).toBeOnTheScreen();
  await fireEvent(input(), 'submitEditing');
  expect(chips()).toEqual(['Remove office', 'Remove Ramen', 'Remove sushi']);
  expect(input()).toHaveDisplayValue('');
});

test('only a tag that does not exist yet has the "new" badge', async () => {
  const user = await open();
  await user.type(input(), 'gift, Ramen,');
  expect(screen.getAllByLabelText('new tag')).toHaveLength(1);
  expect(screen.getByText('new')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Remove Ramen' }));
  expect(screen.queryByLabelText('new tag')).not.toBeOnTheScreen();
});

test('✕ removes its chip, and Backspace in an empty field removes the last chip', async () => {
  const user = await open({ names: ['gift', 'office', 'Ramen'], text: '' });
  await user.press(screen.getByRole('button', { name: 'Remove office' }));
  expect(chips()).toEqual(['Remove gift', 'Remove Ramen']);

  await fireEvent(input(), 'keyPress', { nativeEvent: { key: 'Backspace' } });
  expect(chips()).toEqual(['Remove gift']);
});

test('Backspace in a field with text removes no chip', async () => {
  const user = await open({ names: ['gift'], text: '' });
  await user.type(input(), 'x');
  await fireEvent(input(), 'keyPress', { nativeEvent: { key: 'Backspace' } });
  expect(chips()).toEqual(['Remove gift']);
});

test('while you type, the row shows the tags that match, or says that none match', async () => {
  const user = await open();
  await user.type(input(), 'i');
  expect(suggestions()).toEqual(['#japan-trip', '#office', '#reimbursable']);

  await user.type(input(), 'm');
  expect(suggestions()).toEqual(['#reimbursable']);

  await user.clear(input());
  await user.type(input(), 'Ramen');
  expect(suggestions()).toEqual([]);
  expect(screen.getByText('Enter adds “Ramen” as a new tag.')).toBeOnTheScreen();
});

test('a near match while you type offers the existing tag', async () => {
  const user = await open();
  await user.type(input(), 'ofice');
  expect(screen.getByText('Did you mean')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '#office' }));
  expect(chips()).toEqual(['Remove office']);
  expect(input()).toHaveDisplayValue('');
});

test('a new chip that is near a tag gets a fix that replaces the chip', async () => {
  const user = await open();
  await user.type(input(), 'gift, Japan trip,');
  expect(screen.getByText('“Japan trip” is new.')).toBeOnTheScreen();
  expect(suggestions()).toEqual([]);

  await user.press(screen.getByRole('button', { name: 'Use #japan-trip' }));
  expect(chips()).toEqual(['Remove gift', 'Remove japan-trip']);
  expect(screen.queryByLabelText('new tag')).not.toBeOnTheScreen();
  expect(suggestions()).toEqual(['#office', '#reimbursable']);
});

test('a real new tag gets no question', async () => {
  const user = await open();
  await user.type(input(), 'Ramen,');
  expect(screen.queryByText(/is new/)).not.toBeOnTheScreen();
  expect(suggestions()).toEqual(['#japan-trip', '#office', '#reimbursable']);
});

function FormWithTags() {
  const [value, setValue] = useState(emptyTagEntry);
  const formScroll = useFormScroll();
  return (
    <ScrollView
      ref={(node) => formScroll.ref(node)}
      testID="form-scroll"
      onLayout={(event) => formScroll.onLayout(event)}
    >
      <TagsField value={value} disabled={false} form={formScroll} onChange={setValue} />
    </ScrollView>
  );
}

test('useFormScroll notifies TagsField only while focused and when height changes', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  const getInnerViewRef = jest
    .spyOn(ScrollView.prototype, 'getInnerViewRef')
    .mockReturnValue({} as never);
  const isVisible = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
  const measureInWindow = jest
    .spyOn(View.prototype, 'measureInWindow')
    .mockImplementation(function (this: unknown, cb: unknown) {
      const done = cb as (x: number, y: number, w: number, h: number) => void;
      if (this instanceof ScrollView) done(0, 0, 400, 300);
      else done(0, 260, 400, 100);
    });
  const measureLayout = jest
    .spyOn(View.prototype, 'measureLayout')
    .mockImplementation((_rel: unknown, cb: unknown) =>
      (cb as (x: number, y: number, w: number, h: number) => void)(0, 500, 400, 100),
    );
  try {
    await renderWithQueries(<FormWithTags />);
    await screen.findByRole('button', { name: '#japan-trip' });

    await fireEvent.layout(screen.getByTestId('form-scroll'), {
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
    expect(scrollTo).not.toHaveBeenCalled();

    await fireEvent(input(), 'focus');
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 312, animated: true });

    await fireEvent.layout(screen.getByTestId('form-scroll'), {
      x: 0,
      y: 0,
      width: 400,
      height: 250,
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);

    await fireEvent.layout(screen.getByTestId('form-scroll'), {
      x: 0,
      y: 0,
      width: 400,
      height: 250,
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);

    await fireEvent(input(), 'blur');
    await fireEvent.layout(screen.getByTestId('form-scroll'), {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    expect(scrollTo).toHaveBeenCalledTimes(2);
  } finally {
    scrollTo.mockRestore();
    getInnerViewRef.mockRestore();
    isVisible.mockRestore();
    measureInWindow.mockRestore();
    measureLayout.mockRestore();
  }
});
