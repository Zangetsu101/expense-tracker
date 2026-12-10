/**
 * For Home tests on the stand-in of `expo-sqlite`: the table that only one Home read uses. A test
 * can fail or hold that one read. The Home `screen.test.tsx` checks that no other read uses it.
 */
export const homeReadTables = {
  deck: { table: 'app_settings' },
  list: { table: 'people' },
  spending: { table: 'report_transactions' },
};
