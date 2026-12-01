import { useState } from 'react';
import { render, screen, userEvent, fireEvent } from '@testing-library/react-native';
import type { ManagedCategory } from '@/lib/categories';
import { QuickSelectCategory } from './quick-select-category';

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const builder = { duration: () => builder, reduceMotion: () => builder };
  return {
    __esModule: true,
    default: { View },
    FadeOut: {},
    LinearTransition: builder,
    ReduceMotion: { System: 'system' },
  };
});

beforeEach(() => {
  jest
    .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 390, height: 844, scale: 1, fontScale: 1 });
});
afterEach(() => jest.restoreAllMocks());

const categories: ManagedCategory[] = ['Food', 'Travel', 'Coffee', 'Shopping'].map((name, i) => ({
  id: i + 1,
  name,
  type: 'EXPENSE',
  parentId: null,
  parentName: null,
  emoji: null,
}));
const names = ({ includeHiddenElements = false } = {}) =>
  screen
    .getAllByRole('button', { includeHiddenElements })
    .map((button) => button.props.accessibilityLabel);
// RNTL does not run native layout.
const layout = (id: number, y: number) =>
  fireEvent.layout(screen.getByTestId(`category-chip-${id}`, { includeHiddenElements: true }), {
    x: 0,
    y,
    width: 100,
    height: 40,
  });

test('ranked order changes preserve the selected Category', async () => {
  const onSelect = jest.fn();
  const props = { categories, selectedId: 2, onSelect };
  await render(<QuickSelectCategory {...props} />);
  expect(names()).toEqual(['Food', 'Travel', 'Coffee', 'Shopping']);
  await screen.rerender(<QuickSelectCategory {...props} orderedIds={[4, 3, 2, 1]} />);
  expect(names()).toEqual(['Shopping', 'Coffee', 'Travel', 'Food']);
  expect(screen.getByRole('button', { name: 'Travel', selected: true })).toBeOnTheScreen();
  expect(screen.getByText('Selected: Travel')).toBeOnTheScreen();
});

test('search matches parent paths and retains selection callbacks after reorder', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  function Selection({ orderedIds }: { orderedIds?: number[] }) {
    const [selectedId, setSelectedId] = useState(2);
    return (
      <QuickSelectCategory
        categories={categories.map((c) => (c.id === 3 ? { ...c, parentId: 1 } : c))}
        orderedIds={orderedIds}
        selectedId={selectedId}
        onSelect={(id) => {
          setSelectedId(id);
          onSelect(id);
        }}
      />
    );
  }
  await render(<Selection />);
  await user.type(screen.getByLabelText('Search categories'), 'food');
  expect(names()).toEqual(['Food', 'Food › Coffee']);
  await screen.rerender(<Selection orderedIds={[3, 4, 2, 1]} />);
  expect(names()).toEqual(['Food › Coffee', 'Food']);
  await user.press(screen.getByRole('button', { name: 'Food › Coffee' }));
  expect(onSelect).toHaveBeenCalledWith(3);
  expect(screen.getByRole('button', { name: 'Food › Coffee', selected: true })).toBeOnTheScreen();
  expect(screen.getByText('Selected: Food › Coffee')).toBeOnTheScreen();
  await user.clear(screen.getByLabelText('Search categories'));
  await user.type(screen.getByLabelText('Search categories'), 'absent');
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.getByText('No matching categories')).toBeOnTheScreen();
  expect(screen.getByText('Selected: Food › Coffee')).toBeOnTheScreen();
});

const layoutChips = (rowWidth: number) =>
  fireEvent.layout(screen.getByTestId('category-chips'), {
    x: 0,
    y: 0,
    width: rowWidth,
    height: 136,
  });

test('third-row chips remain accessible, fourth-row chips are hidden, and search reveals them', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await render(<QuickSelectCategory categories={categories} onSelect={onSelect} />);
  await layout(3, 96);
  await layout(4, 144);
  expect(screen.getByRole('button', { name: 'Coffee' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Shopping' })).toBeNull();
  await user.type(screen.getByLabelText('Search categories'), 'shopping');
  await layout(4, 0);
  expect(names()).toEqual(['Shopping']);
  await user.press(screen.getByRole('button', { name: 'Shopping' }));
  expect(onSelect).toHaveBeenCalledWith(4);
});

test('a selected chip in a hidden row takes the last spot that shows', async () => {
  await render(<QuickSelectCategory categories={categories} selectedId={4} onSelect={jest.fn()} />);
  // One chip fits in each row, so the fourth chip is in a hidden row.
  await layoutChips(150);
  for (const [index, id] of [1, 2, 3, 4].entries()) await layout(id, index * 48);
  expect(names({ includeHiddenElements: true })).toEqual(['Food', 'Travel', 'Shopping', 'Coffee']);

  await layout(4, 96);
  await layout(3, 144);
  expect(screen.getByRole('button', { name: 'Shopping', selected: true })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
});

test('disabled choices cannot be selected or searched', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await render(<QuickSelectCategory categories={categories} disabled onSelect={onSelect} />);
  expect(screen.getByLabelText('Search categories')).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Food' }));
  expect(onSelect).not.toHaveBeenCalled();
});

test.each([
  { fontScale: 1, below: 135, at: 136, above: 137 },
  { fontScale: 2, below: 195, at: 196, above: 197 },
])(
  'clipping honors the boundary at font scale $fontScale',
  async ({ fontScale, below, at, above }) => {
    jest
      .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
      .mockReturnValue({ width: 390, height: 844, scale: 1, fontScale });
    await render(<QuickSelectCategory categories={categories} onSelect={jest.fn()} />);
    await layout(1, below);
    await layout(2, at);
    await layout(3, above);
    expect(screen.getByRole('button', { name: 'Food' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Travel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
  },
);
