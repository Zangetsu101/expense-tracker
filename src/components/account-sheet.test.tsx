import { render, screen, userEvent } from '@testing-library/react-native';
import { AccountSheet } from './account-sheet';

/** The labels of the buttons in the sheet content, without the dismiss button of the shared sheet. */
function sheetButtonLabels() {
  return screen
    .getAllByRole('button')
    .map((button) => button.props.accessibilityLabel)
    .filter((label) => label !== 'Dismiss sheet');
}

test('renders the supplied options in order and forwards their actions', async () => {
  const user = userEvent.setup();
  const onSelectAll = jest.fn();
  const onSelectMobile = jest.fn();
  const onAddAccount = jest.fn();
  const onDismiss = jest.fn();
  await render(
    <AccountSheet onAddAccount={onAddAccount} onDismiss={onDismiss}>
      <AccountSheet.Option name="All accounts" selected={false} onPress={onSelectAll} />
      <AccountSheet.Option name="Bank" detail="BDT" selected onPress={jest.fn()} />
      <AccountSheet.Option name="bKash" selected={false} onPress={onSelectMobile} />
    </AccountSheet>,
  );
  expect(sheetButtonLabels()).toEqual(['Done', 'All accounts', 'Bank', 'bKash', 'Add account']);
  expect(screen.getByRole('button', { name: 'Bank', selected: true })).toBeOnTheScreen();
  for (const name of ['All accounts', 'bKash', 'Add account', 'Done']) {
    await user.press(screen.getByRole('button', { name }));
  }
  expect(onSelectAll).toHaveBeenCalledTimes(1);
  expect(onSelectMobile).toHaveBeenCalledTimes(1);
  expect(onAddAccount).toHaveBeenCalledTimes(1);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
