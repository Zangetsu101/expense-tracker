import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ChipGroup } from './chip-group';

const items = [
  { id: 1, label: 'First' },
  { id: 2, label: 'Second' },
  { id: 3, label: 'Third' },
];

const layout = (id: number, y: number, height: number) =>
  fireEvent.layout(screen.getByTestId(`chip-${id}`, { includeHiddenElements: true }), {
    x: 0,
    y,
    width: 80,
    height,
  });

test.each([
  { rows: 2, gap: 8, chipHeight: 40, below: 87, at: 88, above: 89 },
  { rows: 3, gap: 12, chipHeight: 50, below: 173, at: 174, above: 175 },
])(
  'clips chips at and beyond $rows rows with gap $gap and measured height $chipHeight',
  async ({ rows, gap, chipHeight, below, at, above }) => {
    await render(
      <ChipGroup clip={{ rows, defaultRowHeight: 40 }} gap={gap}>
        <ChipGroup.List>
          {items.map((item) => (
            <ChipGroup.Item key={item.id} id={item.id} testID={`chip-${item.id}`}>
              {(accessibilityProps) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  {...accessibilityProps}
                >
                  <Text>{item.label}</Text>
                </Pressable>
              )}
            </ChipGroup.Item>
          ))}
        </ChipGroup.List>
      </ChipGroup>,
    );

    await layout(1, below, chipHeight);
    await layout(2, at, chipHeight);
    await layout(3, above, chipHeight);

    expect(screen.getByRole('button', { name: 'First' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Second' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Third' })).toBeNull();
  },
);

test('supports multi-column grids without clipping', async () => {
  await render(
    <ChipGroup columns={2} gap={8}>
      <ChipGroup.List>
        {items.map((item) => (
          <ChipGroup.Item key={item.id} id={item.id} testID={`chip-${item.id}`}>
            <Pressable accessibilityRole="button" accessibilityLabel={item.label}>
              <Text>{item.label}</Text>
            </Pressable>
          </ChipGroup.Item>
        ))}
      </ChipGroup.List>
      <ChipGroup.Footer>
        <Text>Footer action</Text>
      </ChipGroup.Footer>
    </ChipGroup>,
  );

  expect(screen.getByRole('button', { name: 'First' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Second' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Third' })).toBeOnTheScreen();
  expect(screen.getByText('Footer action')).toBeOnTheScreen();
});
