/**
 * For Reports tests on the stand-in of `expo-sqlite`: the table that only one group of Reports
 * reads uses. A test can fail or hold those reads. The Reports `screen.test.tsx` checks that no
 * other read uses it.
 */
export const reportsReadTables = {
  /** The range report, and the spending history of Pace and Movers. */
  spending: { table: 'report_transactions' },
  /** The lending entries of Net worth. A read for one Account does not use it. */
  netWorth: { table: 'people' },
};
