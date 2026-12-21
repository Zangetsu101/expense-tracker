/**
 * For Reports tests on the stand-in of `expo-sqlite`: for each group of Reports reads, a table
 * that a test can fail or hold. The `spending` table stops every read of Income and spending.
 * Each other table stops only the reads of its own group. The Reports `screen.test.tsx`,
 * `summary-page.test.tsx` and `net-worth-page.test.tsx` check that no other read uses the table.
 */
export const reportsReadTables = {
  /**
   * All reads of Income and spending: the range report, the spending history of Pace and Movers,
   * the Expenses and the bars of the Savings rate on the Month summary page, and the Expenses of
   * Regular payments.
   */
  spending: { table: 'report_transactions' },
  /** The Expenses with their Tags, for the Tag and Size splits of the Month summary page. */
  entries: { table: 'transaction_tags' },
  /** Income and spending by range: the bars of the Savings rate, and You saved on Net worth. */
  savings: { table: 'savings_ranges' },
  /** The totals of the Accounts on some days, for the Net worth card and the Net worth page. */
  worth: { table: 'worth_days' },
  /** The Investments and their months, for the Investments card and page. */
  investments: { table: 'investment_months' },
  /** The repeats that the user confirmed or dismissed, for Regular payments. */
  repeats: { table: 'repeat_choices' },
};
