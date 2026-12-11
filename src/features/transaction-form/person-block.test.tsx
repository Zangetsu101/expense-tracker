import { useState } from 'react';
import { screen, userEvent, within } from '@testing-library/react-native';
import { epochDay } from '@/lib/database';
import { createPerson, type Person } from '@/lib/lending';
import { addLending, storedAccount, storedPerson } from '@/test/app-data';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { required } from '@/test/required';
import { PersonBlock } from './person-block';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));

/**
 * Saves the people out of name order, so that the screen must sort them. The lowercase name checks
 * that the sort ignores case.
 */
beforeEach(async () => {
  await freshDatabase();
  for (const name of ['Eve', 'dan', 'Cara', 'Bob', 'Alice']) await createPerson(name);
});

function Harness({
  onSelect,
  onAddPerson,
}: {
  onSelect?: (person: Person) => void;
  onAddPerson?: (name: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Person | undefined>();
  return (
    <PersonBlock
      name={selected?.name}
      personId={selected?.id}
      query={query}
      onQuery={setQuery}
      currency="BDT"
      disabled={false}
      onSelect={(person) => {
        setSelected(person);
        onSelect?.(person);
      }}
      onAddPerson={onAddPerson}
    />
  );
}

test('shows at most four people by name with their balances, and reveals others when searched', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await addLending({
    personId: required(await storedPerson('Bob')).id,
    kind: 'LEND',
    amountMinor: 2500,
    date: epochDay(new Date(2026, 0, 5, 12)),
    note: null,
    accountId: required(await storedAccount('Cash')).id,
  });
  await renderWithQueries(<Harness onSelect={onSelect} />);

  await screen.findByRole('button', { name: 'Alice' });
  expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
    'Alice',
    'Bob',
    'Cara',
    'dan',
  ]);
  expect(screen.queryByRole('button', { name: 'Eve' })).toBeNull();
  expect(
    within(screen.getByRole('button', { name: 'Bob' })).getByText('owes you BDT 25'),
  ).toBeOnTheScreen();
  expect(
    within(screen.getByRole('button', { name: 'Alice' })).getByText('No recorded balance in BDT'),
  ).toBeOnTheScreen();

  await user.type(screen.getByLabelText('Search people'), 'eve');
  await user.press(screen.getByRole('button', { name: 'Eve' }));
  expect(onSelect).toHaveBeenCalledWith(await storedPerson('Eve'));
  expect(screen.getByText('With Eve')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Eve', selected: true })).toBeOnTheScreen();
});

test('offers adding a new person when no exact match exists', async () => {
  const user = userEvent.setup();
  const onAddPerson = jest.fn();
  await renderWithQueries(<Harness onAddPerson={onAddPerson} />);

  await screen.findByRole('button', { name: 'Alice' });
  await user.type(screen.getByLabelText('Search people'), 'Zara');
  expect(screen.getByText('No matching people.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Add “Zara”' }));
  expect(onAddPerson).toHaveBeenCalledWith('Zara');
  expect(screen.getByLabelText('Search people')).toHaveDisplayValue('');
});
