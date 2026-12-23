# How to write tests

## Choose and run a suite

Write UI tests with Jest and React Native Testing Library (RNTL). Place each
`.test.tsx` file beside the component or feature it exercises, outside Expo
Router's route directory. For Node tests, use `.node.test.ts` and run
`pnpm test:node`. Node strips types at runtime, so Node suites use only erasable
TypeScript syntax.

Run a focused UI suite with `pnpm test:ui --runTestsByPath <path>`, or a Node
suite with `node --test <path>`. Run `pnpm typecheck` separately, because Jest
and Node do not check types. Run `pnpm check` before finishing.

## Owner tests

Extend the owner test of a behavior:

- Node tests own the rules for calculation, format and queries, because the Node suite
  runs in seconds. A screen test checks one case, to show that the screen uses the rule.
- The Pace [`pace-page.test.tsx`](../src/features/reports/pace-page.test.tsx) owns the
  behavior of `PeriodPage`, such as the stepper, the link parameters and Retry. The tests
  of the other pages that use `PeriodPage` check only what each page adds, such as its
  content, its use of the selected Currency, and the place of its refresh alert.

## Behavior and isolation

Render real React Native controls, list rows, and application children. Assert
visible results, accessibility states, and public callbacks so tests survive
changes to component structure and styling.

Keep fixtures typed and scenarios independent. For controlled props, use a small
stateful parent to exercise callbacks and the resulting UI together. Keep setup
explicit. Extract shared render helpers when repeated provider setup justifies one.

To read a value that can be missing, such as the result of `find()`, use `required()` or
`requiredKind()` from [`required.ts`](../src/test/required.ts).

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

When each of these tests ends, `checkLedger()` checks the database against the `ledgerChecks`
in [`backup-restore.ts`](../src/lib/backup-restore.ts). Rows that a test inserts with SQL must
also pass. If the check fails, correct the write or the fixture. Call `skipLedgerCheck()` only
in a test whose purpose is to store bad data.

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

To block one read of a screen, give `holdQueries` or `failQueries` a `table` that only that
read uses. The match is on the SQL text, so a view such as `report_transactions` is a table of
its own. Name each of these tables once, and add a test that fails when another read starts to
use it. For an example, see [`home-read-tables.ts`](../src/test/home-read-tables.ts) and its
check in the Home [`screen.test.tsx`](../src/features/home/screen.test.tsx). To check that a
retry reads nothing more, hold a table that the other reads use. Then expect
`client.isFetching()` to be `0` after the retry.

A data function that takes a connection can run on a `node:sqlite` database of its own.
Pass it `expoQueries(db)`, or `expoConnection(db)` when it needs transactions, from
[`expo-queries.ts`](../src/test/expo-queries.ts).

Shared setup is in [`app-data.ts`](../src/test/app-data.ts). For example, `replaceAccounts()`
replaces the Accounts of a new install, and `addedId()` returns the id of the Transaction that
a write adds. To read what a screen saved, call `recordAddedIds()` before the screen opens,
and read each id with a public read.

## Property tests

A property test checks a rule on random data. Write one when a rule must hold for every
input, a mistake is costly, and the inputs have more combinations than examples can cover.
Use an example test for all other behavior. The only property test is
[`backup-round-trip.node.test.ts`](../src/lib/backup-round-trip.node.test.ts), which restores
random ledgers from [`random-ledger.ts`](../src/test/random-ledger.ts).

- Make data only with the public functions of the app, such as the write functions, so that
  each failure is one that a user can reach.
- `await` each `fc.assert()`. It returns a promise, also for a synchronous property. Without
  `await`, a failed property can look like a pass.
- Make sure that the property can fail: add a temporary fault to the code, and see the
  failure. A new table or a new kind of Transaction also needs a place in the generator.

A failure prints a `seed`, a `path`, and the smallest input that fails. To repeat it, copy
the line with the seed into the options of `fc.assert()`, for example
`{ numRuns: 200, seed: 42, path: '4:0:1', endOnFailure: true }`. The seed gives the same input
only while the generator is unchanged. So save each real failure as an example test, and then
remove the seed.

## Backups at the external seams

For backup, export and import tests, replace only Google and the phone. The real backup,
export and schedule modules then run against the database stand-in:

- Google: replace `@/lib/google-sign-in` and `@/lib/google-drive` with `googleSignInStandIn`
  and `googleDriveStandIn` from [`fake-google.ts`](../src/test/fake-google.ts), for example
  `jest.mock('@/lib/google-drive', () => jest.requireActual('@/test/fake-google').googleDriveStandIn)`.
  `google` sets the account chooser and holds an in-memory Drive. To make one Drive call
  fail or wait, replace that method on `google.drive.folder`.
- Device files: replace `expo-document-picker`, `expo-file-system`, `expo-file-system/legacy`
  and `expo-sharing` with the stand-ins in
  [`fake-device-files.ts`](../src/test/fake-device-files.ts). `deviceFiles` sets the picked
  file and the folder permission, holds the share sheet open, and records what the app
  wrote and shared.
- Background schedule: mock `expo-task-manager` and `expo-background-task` in the test file
  that checks the schedule.

Each fake file describes its controls in comments. Call `google.reset()` and
`deviceFiles.reset()` before each test. Connect Drive with the public `driveBackups`
functions, such as `connect()`. `freshDatabase()` erases the saved Drive state, so make any
backup file that needs a fresh database before you connect Drive. The Drive HTTP client
has its own tests against a local HTTP server, so UI tests replace the client, not `fetch`.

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

`src/test/setup.ts` mocks native modules for every UI test. Read it before you mock a
native module in a test file.

Use each shared shim as it is. When one test needs other behavior, override the shim
with a local `jest.mock()` in that test file. For example, a test that checks non-zero
insets mocks `react-native-safe-area-context`.

Move a mock to `src/test/setup.ts` when it keeps no state, multiple test files need
it, and each file needs the same version. Keep a mock local to its test file when a
test asserts on it, such as navigation spies from `expo-router`, or when a test opts
in to it, such as the database stand-in for `expo-sqlite`.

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
