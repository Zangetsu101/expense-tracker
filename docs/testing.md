# How to write tests

## Choose and run a suite

Write UI tests with Jest and React Native Testing Library (RNTL). Place each
`.test.tsx` file beside the component or feature it exercises, outside Expo
Router's route directory. For Node tests, use `.node.test.ts` and run
`pnpm test:node`. Node strips TypeScript syntax at runtime. The migrated Node
suites have legacy fixtures and stay outside the app's typecheck for now.

Run a focused UI suite with `pnpm test:ui --runTestsByPath <path>`, or a Node
suite with `node --test <path>`. Run `pnpm typecheck` separately because Jest
transpiles TypeScript. Run `pnpm check` before finishing.

## Behavior and isolation

Render real React Native controls, list rows, and application children. Assert
visible results, accessibility states, and public callbacks so tests survive
changes to component structure and styling.

Keep fixtures typed and scenarios independent. For controlled props, use a small
stateful parent to exercise callbacks and the resulting UI together. Keep setup
explicit. Extract shared render helpers when repeated provider setup justifies one.

When a saved choice should survive leaving a screen, unmount and reopen it
with the same query client and check the choice. To test persistence across
app launches, render with a fresh client over the same database.

## Data at the SQLite seam

Do not mock `@/lib/*` data modules. Replace only `expo-sqlite` with the in-memory
stand-in in [`expo-sqlite-stand-in.ts`](../src/test/expo-sqlite-stand-in.ts), so the
real data modules run against `node:sqlite`:

- In Jest, add `jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'))`.
- In Node, call `registerSqliteStandIn()` from
  [`node-sqlite-stand-in.ts`](../src/test/node-sqlite-stand-in.ts), then load app modules
  with `await import()`.

Call `freshDatabase()` from [`fresh-database.ts`](../src/test/fresh-database.ts) before each
test. It restores the database of a new install. Set up data with the public write
functions, such as `createAccount`. Assert the result on the screen or with a public read.

The stand-in also gives the tests control of the store:

- `holdQueries()` keeps reads and writes pending until `release()` or `fail(error)`. With
  `{ table }`, it holds only the statements that use that table, so the other reads finish.
- `failQueries(error, { table, writes })` makes reads or writes fail, as a failing disk does.
  `failCommits(error)` makes transactions roll back.
- `omitRows(match)` makes matching reads return no rows. It matches SQL text, so use it only
  for a race between two reads that no test can reach through the app.
- `failReadsAfterNextCommit(error)` lets a write succeed and makes the refresh after it fail.
- `holdQueriesAfterNextCommit()` lets a write succeed and keeps the refresh after it pending.
- `sqlite` is the store itself. Prefer the screen or a public read, such as `loadTransfer()`.
  Use `sqlite` only for rows that no public read returns, for state at the moment of a data
  change, or for a write that the screen must not see.

Shared setup is in [`app-data.ts`](../src/test/app-data.ts). For example, `replaceAccounts()`
replaces the Accounts of a new install, and `addedId()` returns the id of the Transaction that
a write adds. To read what a screen saved, call `recordAddedIds()` before the screen opens,
and read each id with a public read.

## Pending reads and refreshes

For a pending read or write, use a promise the test can resolve or reject, or a hold from
the stand-in. TanStack Query sends query state to React on a zero-delay timer, so the screen
shows each change one tick after the `act` that causes it. This includes the refresh after
a write. Wait for the pending UI with `findBy*` or `waitFor`. Then assert what the user can
see and which controls they can use. Settle the promise inside `act`, and wait for the
resulting UI in the same way. To check that a refresh leaves the UI unchanged, first wait
until `client.isFetching()` is `0`. When a test leaves a read pending, clear the query
client inside `act` in the teardown.

## Queries and interactions

- Prefer `screen.getByRole` with an accessible name. Use `getByLabelText` for inputs.
  Distinguish similar controls with specific names or scoped queries.
- Use a `testID` only for an element that cannot be an accessibility element. Before you
  add one, make sure that no role, label or text query can find the element. For example,
  `fireEvent.layout` needs the view that has `onLayout`, because RNTL does not send a layout
  event to a parent view. If that view is a layout wrapper, a `testID` is correct.
- Use `queryBy*` for absence and `findBy*` for asynchronously appearing results.
- Create a fresh `userEvent.setup()` instance per interactive test and await its
  interactions.
- With RNTL 14, also await `render`, `rerender`, and `unmount`. These helpers handle
  `act` and automatic cleanup. Use explicit `act` for external callbacks or
  controlled promise resolutions that update rendered state.

## Console output

A passing run prints no React errors. [`src/test/setup.ts`](../src/test/setup.ts) does
not log an error that an error boundary catches. Assert the error fallback on
the screen. Do not replace `console.error` in a test, because that also hides
`act` warnings.

## Native interactions

`src/test/setup.ts` holds the native shims that every UI test gets:

- `react-native-reanimated` and `react-native-worklets` use their library mocks.
- `react-native-gesture-handler` maps `Touchable` to `Pressable`.
- `expo-symbols` renders no icon.
- `react-native-safe-area-context` uses its library mock. Insets are zero unless a
  `SafeAreaProvider` supplies metrics.
- `@/components/app-sheet` maps to the shared `<Modal>` sheet in `app-sheet.tsx`.
  Without this shim, Jest picks `app-sheet.ios.tsx`, which needs `@expo/ui`.

Do not repeat these mocks in a test file. To change a shim for one test, write a
local `jest.mock()` that overrides it. For example, a test that checks non-zero
insets mocks `react-native-safe-area-context`.

Promote a mock to `src/test/setup.ts` only when it keeps no state, multiple tests
need it, and each test needs the same version. Keep these mocks local to each test
file: mocks that a test asserts on, such as navigation spies from `expo-router`, and
opt-in stand-ins, such as the database from `expo-sqlite`.

In each mock, preserve rendered children and public callback contracts. Exercise
native dialog choices through the buttons supplied to the native alert function.

Use device checks for native gestures, focus behavior, animation timing, and visual
layout.

## Examples

For search and controlled selection, see
[`screen.test.tsx`](../src/features/transaction-search/screen.test.tsx). For pending
operations and retry, see
[`settings-data-actions.test.tsx`](../src/components/settings-data-actions.test.tsx).
For native confirmation callbacks, see
[`backup-settings.test.tsx`](../src/components/backup-settings.test.tsx).
For screens on the SQLite stand-in, see the Accounts
[`screen.test.tsx`](../src/features/accounts/screen.test.tsx),
[`investment-screen.test.tsx`](../src/features/accounts/investment-screen.test.tsx), the
receipt [`screen.test.tsx`](../src/features/receipt/screen.test.tsx) and the Quick Add
[`screen.test.tsx`](../src/features/quick-add/screen.test.tsx).
