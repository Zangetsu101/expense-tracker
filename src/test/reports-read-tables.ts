/**
 * For Reports tests on the stand-in of `expo-sqlite`: for each group of Reports reads, the table
 * that only that group uses. A test can fail or hold the reads of one group. The Reports
 * `screen.test.tsx` checks that no other read uses the table.
 */
export const reportsReadTables = {
  /** The range report, and the spending history of Pace and Movers. */
  spending: { table: 'report_transactions' },
  /** The lending entries of Net worth. A read for one Account does not use it. */
  netWorth: { table: 'people' },
};
