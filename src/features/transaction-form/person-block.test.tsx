import { useState } from 'react';
import { screen, userEvent } from '@testing-library/react-native';
import { listLendingTotals, listPeople, type Person } from '@/lib/lending';
import { renderWithQueries } from '@/test/render-with-queries';
import { PersonBlock } from './person-block';

jest.mock('@/lib/lending', () => ({
  listPeople: jest.fn(),
  listLendingTotals: jest.fn(),
}));

const people: Person[] = ['Alice', 'Bob', 'Cara', 'Dan', 'Eve'].map((name, index) => ({
  id: index + 1,
  name,
}));

beforeEach(() => {
  jest.mocked(listPeople).mockResolvedValue(people);
  jest.mocked(listLendingTotals).mockResolvedValue([]);
});

afterEach(() => jest.clearAllMocks());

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
      currency="USD"
      disabled={false}
      onSelect={(person) => {
        setSelected(person);
        onSelect?.(person);
      }}
      onAddPerson={onAddPerson}
    />
  );
}

test('shows at most four people and reveals others when searched', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await renderWithQueries(<Harness onSelect={onSelect} />);

  await screen.findByRole('button', { name: 'Alice' });
  expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
    'Alice',
    'Bob',
    'Cara',
    'Dan',
  ]);
  expect(screen.queryByRole('button', { name: 'Eve' })).toBeNull();

  await user.type(screen.getByLabelText('Search people'), 'eve');
  await user.press(screen.getByRole('button', { name: 'Eve' }));
  expect(onSelect).toHaveBeenCalledWith({ id: 5, name: 'Eve' });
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
