import { useState } from 'react';
import { render, screen, userEvent, fireEvent } from '@testing-library/react-native';
import type { ManagedCategory } from '@/lib/categories';
import { QuickSelectCategory } from './quick-select-category';

const oneChipPerRowWidth = 100;

const categories: ManagedCategory[] = ['Food', 'Travel', 'Coffee', 'Shopping'].map((name, i) => ({
  id: i + 1,
  name,
  type: 'EXPENSE',
  parentId: null,
  parentName: null,
  emoji: null,
}));

const names = () => screen.getAllByRole('button').map((button) => button.props.accessibilityLabel);

const layoutChips = (rowWidth: number) =>
  fireEvent.layout(screen.getByTestId('category-chips'), {
    x: 0,
    y: 0,
    width: rowWidth,
    height: 136,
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

test('third-row chips remain accessible, fourth-row chips are omitted, and search reveals them', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await render(<QuickSelectCategory categories={categories} onSelect={onSelect} />);
  expect(screen.queryByText(/^Selected:/)).toBeNull();
  await layoutChips(oneChipPerRowWidth);
  expect(names()).toEqual(['Food', 'Travel', 'Coffee']);
  expect(screen.getByRole('button', { name: 'Coffee' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Shopping' })).toBeNull();
  await user.type(screen.getByLabelText('Search categories'), 'shopping');
  expect(names()).toEqual(['Shopping']);
  await user.press(screen.getByRole('button', { name: 'Shopping' }));
  expect(onSelect).toHaveBeenCalledWith(4);
});

test('a selected chip in a hidden row takes the last spot that shows', async () => {
  await render(<QuickSelectCategory categories={categories} selectedId={4} onSelect={jest.fn()} />);
  await layoutChips(oneChipPerRowWidth);
  expect(names()).toEqual(['Food', 'Travel', 'Shopping']);
  expect(screen.getByRole('button', { name: 'Shopping', selected: true })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
});

test('a selected chip beyond the initial probe batch is measured and kept visible', async () => {
  const manyCategories: ManagedCategory[] = Array.from({ length: 24 }, (_, i) => ({
    id: i + 1,
    name: `Category ${i + 1}`,
    type: 'EXPENSE',
    parentId: null,
    parentName: null,
    emoji: null,
  }));
  await render(
    <QuickSelectCategory categories={manyCategories} selectedId={20} onSelect={jest.fn()} />,
  );
  expect(screen.getByRole('button', { name: 'Category 20', selected: true })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Category 24' })).toBeNull();
});

test('short categories spanning multiple probe batches all render when they fit in three rows', async () => {
  const shortCategories: ManagedCategory[] = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    name: String.fromCharCode(65 + i),
    type: 'EXPENSE',
    parentId: null,
    parentName: null,
    emoji: null,
  }));
  await render(<QuickSelectCategory categories={shortCategories} onSelect={jest.fn()} />);
  expect(names()).toHaveLength(20);
  expect(screen.getByRole('button', { name: 'T' })).toBeEnabled();
});

test('disabled choices cannot be selected or searched', async () => {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  await render(<QuickSelectCategory categories={categories} disabled onSelect={onSelect} />);
  expect(screen.getByLabelText('Search categories')).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Food' }));
  expect(onSelect).not.toHaveBeenCalled();
});
