import type { SQLiteDatabase } from 'expo-sqlite';
import { checkLedger, clearInvalidCardPayers, type Connection } from './backup-restore.ts';

// The SQLite schema of the legs model (ADR 0013). A new install runs it, and every later
// start runs it again. Tables and triggers use IF NOT EXISTS.
// Views are dropped and created again, so that a change to a view reaches old installs.
//
// A Transaction has one or more legs. Each leg moves a signed amount on one Account
// or one Person, in that leg's Currency:
//
//   EXPENSE         one Account leg < 0
//   INCOME          one Account leg > 0
//   TRANSFER        two Account legs: source < 0, destination > 0
//   LENDING         an Account leg and a Person leg with opposite signs
//   WRITE_OFF       one Person leg: LENT < 0, BORROWED > 0
//   REIMBURSEMENT   one Account leg > 0, and a row in reimbursements
//   VALUATION       one signed Investment leg
//
// A positive Person leg means that the person owes the user more, or the user owes less.
// LENDING and WRITE_OFF also store the Direction (ADR 0003). With the sign of the Account
// leg it gives the old lending kind:
//
//   LENT      Account < 0: LEND     Account > 0: RECEIVE_REPAYMENT   no Account: WRITE_OFF_LENT
//   BORROWED  Account > 0: BORROW   Account < 0: REPAY               no Account: WRITE_OFF_BORROWED

/** PRAGMA user_version of a database with this schema. Version 0 is a new database. */
export const LEGS_SCHEMA_VERSION = 3;

const transactionTable = (table = 'transactions') => `CREATE TABLE IF NOT EXISTS ${table} (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL
    CHECK(kind IN ('EXPENSE', 'INCOME', 'TRANSFER', 'LENDING', 'WRITE_OFF', 'REIMBURSEMENT', 'VALUATION')),
  direction TEXT CHECK(direction IN ('LENT', 'BORROWED')),
  date INTEGER NOT NULL,
  categoryId INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT,
  excludeFromReport INTEGER NOT NULL DEFAULT 0 CHECK(excludeFromReport IN (0, 1)),
  CHECK((kind IN ('LENDING', 'WRITE_OFF')) = (direction IS NOT NULL)),
  CHECK(categoryId IS NULL OR kind IN ('EXPENSE', 'INCOME')),
  CHECK(excludeFromReport = 0 OR kind IN ('EXPENSE', 'INCOME', 'REIMBURSEMENT'))
);
`;

export const legsSchema = `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  currencyCode TEXT NOT NULL,
  openingBalanceMinor INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1))
);

CREATE TABLE IF NOT EXISTS credit_cards (
  accountId INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  parentAccountId INTEGER REFERENCES accounts(id),
  statementDay INTEGER CHECK(statementDay BETWEEN 1 AND 31),
  dueDay INTEGER CHECK(dueDay BETWEEN 1 AND 31),
  CHECK(accountId != parentAccountId)
);

-- The statement dates of a Credit Card (ADR 0016). A month is year * 12 + zero-based month.
-- The usual days that a card had in the months before beforeMonth.
CREATE TABLE IF NOT EXISTS card_earlier_days (
  accountId INTEGER NOT NULL REFERENCES credit_cards(accountId) ON DELETE CASCADE,
  beforeMonth INTEGER NOT NULL,
  statementDay INTEGER NOT NULL CHECK(statementDay BETWEEN 1 AND 31),
  dueDay INTEGER CHECK(dueDay BETWEEN 1 AND 31),
  PRIMARY KEY(accountId, beforeMonth)
);
-- The dates that the user changed for the statement of one month. Null is the usual date.
CREATE TABLE IF NOT EXISTS card_changed_statements (
  accountId INTEGER NOT NULL REFERENCES credit_cards(accountId) ON DELETE CASCADE,
  month INTEGER NOT NULL,
  statementDate INTEGER,
  dueDate INTEGER,
  PRIMARY KEY(accountId, month),
  CHECK(statementDate IS NOT NULL OR dueDate IS NOT NULL),
  CHECK(dueDate > statementDate)
);

CREATE TABLE IF NOT EXISTS investments (
  accountId INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('EXPENSE', 'INCOME')),
  parentId INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  iconKey TEXT
);

CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) > 0)
);

${transactionTable()}
CREATE INDEX IF NOT EXISTS transactions_date ON transactions(date);

CREATE TABLE IF NOT EXISTS legs (
  id INTEGER PRIMARY KEY,
  transactionId INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  accountId INTEGER REFERENCES accounts(id),
  personId INTEGER REFERENCES people(id),
  currencyCode TEXT NOT NULL,
  amountMinor INTEGER NOT NULL CHECK(amountMinor <> 0),
  CHECK((accountId IS NULL) <> (personId IS NULL))
);
CREATE INDEX IF NOT EXISTS legs_transaction ON legs(transactionId);
CREATE INDEX IF NOT EXISTS legs_account ON legs(accountId) WHERE accountId IS NOT NULL;
CREATE INDEX IF NOT EXISTS legs_person ON legs(personId) WHERE personId IS NOT NULL;

CREATE TABLE IF NOT EXISTS line_items (
  id INTEGER PRIMARY KEY,
  transactionId INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  amountMinor INTEGER NOT NULL,
  quantity REAL
);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE
);

CREATE TABLE IF NOT EXISTS transaction_tags (
  transactionId INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  tagId INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY(transactionId, tagId)
);

CREATE TABLE IF NOT EXISTS split_shares (
  expenseId INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  personId INTEGER NOT NULL REFERENCES people(id),
  amountMinor INTEGER NOT NULL CHECK(amountMinor >= 0),
  PRIMARY KEY(expenseId, personId)
);

-- A null personId is a shop refund.
CREATE TABLE IF NOT EXISTS reimbursements (
  transactionId INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  expenseId INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  personId INTEGER,
  FOREIGN KEY(expenseId, personId) REFERENCES split_shares(expenseId, personId) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS reimbursements_expense_person ON reimbursements(expenseId, personId);

CREATE TABLE IF NOT EXISTS investment_dividends (
  transactionId INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  investmentAccountId INTEGER NOT NULL REFERENCES investments(accountId)
);
CREATE INDEX IF NOT EXISTS dividends_investment ON investment_dividends(investmentAccountId);

-- One row for each setting. Each value is JSON.
-- Portable: favoriteAccountId, displayRate. Device-local: every other key.
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- The repeats that the user confirmed or dismissed on the Regular payments page. They stay on
-- this phone only. The backup does not include them, so the backup format does not change. A
-- restore deletes them, because their keys do not match the restored data.
CREATE TABLE IF NOT EXISTS repeat_choices (
  categoryId INTEGER,
  noteKey TEXT NOT NULL,
  currencyCode TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('CONFIRMED', 'DISMISSED')),
  name TEXT NOT NULL,
  usualMinor INTEGER NOT NULL,
  usualOffset INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS repeat_choice_key
  ON repeat_choices(IFNULL(categoryId, 0), noteKey, currencyCode);

-- Expo opens a separate connection for exclusive writes, where foreign_keys may be off.
-- These triggers do the work of the foreign key actions on every connection, and they
-- check the rules that span tables.

-- Deletes: cascades and guards.
CREATE TRIGGER IF NOT EXISTS delete_transaction_children AFTER DELETE ON transactions BEGIN
  DELETE FROM reimbursements WHERE transactionId = OLD.id;
  DELETE FROM split_shares WHERE expenseId = OLD.id;
  DELETE FROM legs WHERE transactionId = OLD.id;
  DELETE FROM line_items WHERE transactionId = OLD.id;
  DELETE FROM transaction_tags WHERE transactionId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS keep_reimbursed_expense BEFORE DELETE ON transactions
  WHEN EXISTS (SELECT 1 FROM reimbursements WHERE expenseId = OLD.id)
  BEGIN SELECT RAISE(ABORT, 'This expense has linked reimbursements. Delete them first.'); END;
CREATE TRIGGER IF NOT EXISTS keep_reimbursed_split_share BEFORE DELETE ON split_shares
  WHEN EXISTS (SELECT 1 FROM reimbursements
    WHERE expenseId = OLD.expenseId AND personId = OLD.personId)
  BEGIN SELECT RAISE(ABORT, 'This share has linked reimbursements. Delete them first.'); END;
CREATE TRIGGER IF NOT EXISTS keep_split_expense_legs BEFORE DELETE ON legs
  WHEN EXISTS (SELECT 1 FROM transactions WHERE id = OLD.transactionId) AND (
    EXISTS (SELECT 1 FROM reimbursements WHERE expenseId = OLD.transactionId)
    OR EXISTS (SELECT 1 FROM split_shares WHERE expenseId = OLD.transactionId))
  BEGIN SELECT RAISE(ABORT, 'Update the legs of a split or reimbursed expense. Do not replace them.'); END;
CREATE TRIGGER IF NOT EXISTS clear_deleted_category AFTER DELETE ON categories BEGIN
  UPDATE categories SET parentId = NULL WHERE parentId = OLD.id;
  UPDATE transactions SET categoryId = NULL WHERE categoryId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS delete_category_repeats AFTER DELETE ON categories BEGIN
  DELETE FROM repeat_choices WHERE categoryId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS delete_tag_links AFTER DELETE ON tags BEGIN
  DELETE FROM transaction_tags WHERE tagId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS keep_used_account BEFORE DELETE ON accounts
  WHEN EXISTS (SELECT 1 FROM legs WHERE accountId = OLD.id)
    OR EXISTS (SELECT 1 FROM credit_cards WHERE parentAccountId = OLD.id)
  BEGIN SELECT RAISE(ABORT, 'This account is still used.'); END;
CREATE TRIGGER IF NOT EXISTS delete_card_settings AFTER DELETE ON accounts BEGIN
  DELETE FROM credit_cards WHERE accountId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS delete_card_dates AFTER DELETE ON credit_cards BEGIN
  DELETE FROM card_earlier_days WHERE accountId = OLD.accountId;
  DELETE FROM card_changed_statements WHERE accountId = OLD.accountId;
END;
CREATE TRIGGER IF NOT EXISTS keep_used_person BEFORE DELETE ON people
  WHEN EXISTS (SELECT 1 FROM legs WHERE personId = OLD.id)
    OR EXISTS (SELECT 1 FROM split_shares WHERE personId = OLD.id)
    OR EXISTS (SELECT 1 FROM reimbursements WHERE personId = OLD.id)
  BEGIN SELECT RAISE(ABORT, 'This person is still used.'); END;

-- Legs: each leg must fit the kind of its Transaction, and an Account leg must use the
-- Currency of its Account. The number of legs is checked by the invariants, because a
-- trigger sees only one row.
CREATE TRIGGER IF NOT EXISTS leg_fits_on_insert BEFORE INSERT ON legs
  WHEN NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.transactionId AND (
    (t.kind = 'EXPENSE' AND NEW.accountId IS NOT NULL AND NEW.amountMinor < 0) OR
    (t.kind IN ('INCOME', 'REIMBURSEMENT') AND NEW.accountId IS NOT NULL AND NEW.amountMinor > 0) OR
    (t.kind = 'TRANSFER' AND NEW.accountId IS NOT NULL) OR
    (t.kind = 'VALUATION' AND EXISTS (SELECT 1 FROM investments WHERE accountId = NEW.accountId)) OR
    t.kind = 'LENDING' OR
    (t.kind = 'WRITE_OFF' AND NEW.personId IS NOT NULL
      AND (NEW.amountMinor < 0) = (t.direction = 'LENT'))))
  OR (NEW.accountId IS NOT NULL
    AND NEW.currencyCode IS NOT (SELECT currencyCode FROM accounts WHERE id = NEW.accountId))
  OR (NEW.personId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM people WHERE id = NEW.personId))
  BEGIN SELECT RAISE(ABORT, 'This leg does not fit its Transaction or Account.'); END;
CREATE TRIGGER IF NOT EXISTS leg_fits_on_update
  BEFORE UPDATE OF transactionId, accountId, personId, currencyCode, amountMinor ON legs
  WHEN NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.transactionId AND (
    (t.kind = 'EXPENSE' AND NEW.accountId IS NOT NULL AND NEW.amountMinor < 0) OR
    (t.kind IN ('INCOME', 'REIMBURSEMENT') AND NEW.accountId IS NOT NULL AND NEW.amountMinor > 0) OR
    (t.kind = 'TRANSFER' AND NEW.accountId IS NOT NULL) OR
    (t.kind = 'VALUATION' AND EXISTS (SELECT 1 FROM investments WHERE accountId = NEW.accountId)) OR
    t.kind = 'LENDING' OR
    (t.kind = 'WRITE_OFF' AND NEW.personId IS NOT NULL
      AND (NEW.amountMinor < 0) = (t.direction = 'LENT'))))
  OR (NEW.accountId IS NOT NULL
    AND NEW.currencyCode IS NOT (SELECT currencyCode FROM accounts WHERE id = NEW.accountId))
  OR (NEW.personId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM people WHERE id = NEW.personId))
  BEGIN SELECT RAISE(ABORT, 'This leg does not fit its Transaction or Account.'); END;

-- Split and reimbursed Expenses keep their kind and Currency (ADR 0011).
CREATE TRIGGER IF NOT EXISTS preserve_reimbursement_expense_kind BEFORE UPDATE OF kind ON transactions
  WHEN NEW.kind <> OLD.kind AND (
    EXISTS (SELECT 1 FROM reimbursements WHERE expenseId = OLD.id OR transactionId = OLD.id)
    OR EXISTS (SELECT 1 FROM split_shares WHERE expenseId = OLD.id))
  BEGIN SELECT RAISE(ABORT, 'Cannot change the type or currency of a split or reimbursed expense'); END;
CREATE TRIGGER IF NOT EXISTS preserve_reimbursement_expense_currency
  BEFORE UPDATE OF currencyCode ON legs
  WHEN NEW.currencyCode <> OLD.currencyCode AND (
    EXISTS (SELECT 1 FROM reimbursements
      WHERE expenseId = OLD.transactionId OR transactionId = OLD.transactionId)
    OR EXISTS (SELECT 1 FROM split_shares WHERE expenseId = OLD.transactionId))
  BEGIN SELECT RAISE(ABORT, 'Cannot change the type or currency of a split or reimbursed expense'); END;
CREATE TRIGGER IF NOT EXISTS keep_account_currency BEFORE UPDATE OF currencyCode ON accounts
  WHEN NEW.currencyCode <> OLD.currencyCode
    AND EXISTS (SELECT 1 FROM legs WHERE accountId = OLD.id)
  BEGIN SELECT RAISE(ABORT, 'Currency cannot be changed.'); END;

-- Reimbursements: a REIMBURSEMENT pays back an EXPENSE in the same Currency, not earlier.
CREATE TRIGGER IF NOT EXISTS reimbursement_fits BEFORE INSERT ON reimbursements
  WHEN (SELECT kind FROM transactions WHERE id = NEW.transactionId) IS NOT 'REIMBURSEMENT'
    OR (SELECT kind FROM transactions WHERE id = NEW.expenseId) IS NOT 'EXPENSE'
    OR (SELECT date FROM transactions WHERE id = NEW.transactionId)
      < (SELECT date FROM transactions WHERE id = NEW.expenseId)
    OR (NEW.personId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM split_shares
      WHERE expenseId = NEW.expenseId AND personId = NEW.personId))
  BEGIN SELECT RAISE(ABORT, 'This reimbursement does not fit its expense.'); END;

-- These checks also run on connections with foreign keys off.
CREATE TRIGGER IF NOT EXISTS investment_fits BEFORE INSERT ON investments
  WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.accountId)
    OR EXISTS (SELECT 1 FROM credit_cards WHERE accountId = NEW.accountId OR parentAccountId = NEW.accountId)
  BEGIN SELECT RAISE(ABORT, 'This Account must exist and have no links to a Credit Card.'); END;
CREATE TRIGGER IF NOT EXISTS keep_dividend_destination_investment BEFORE INSERT ON investments
  WHEN EXISTS (SELECT 1 FROM investment_dividends d JOIN legs l ON l.transactionId = d.transactionId
    WHERE l.accountId = NEW.accountId)
  BEGIN SELECT RAISE(ABORT, 'Delete the dividends paid into this Account before changing its kind.'); END;
CREATE TRIGGER IF NOT EXISTS keep_dividend_destination_card BEFORE INSERT ON credit_cards
  WHEN EXISTS (SELECT 1 FROM investment_dividends d JOIN legs l ON l.transactionId = d.transactionId
    WHERE l.accountId = NEW.accountId)
  BEGIN SELECT RAISE(ABORT, 'Delete the dividends paid into this Account before changing its kind.'); END;
CREATE TRIGGER IF NOT EXISTS investment_card_insert BEFORE INSERT ON credit_cards
  WHEN EXISTS (SELECT 1 FROM investments WHERE accountId IN (NEW.accountId, NEW.parentAccountId))
  BEGIN SELECT RAISE(ABORT, 'Choose a liquid Account for this Credit Card.'); END;
CREATE TRIGGER IF NOT EXISTS keep_investment BEFORE DELETE ON investments
  WHEN EXISTS (SELECT 1 FROM investment_dividends WHERE investmentAccountId = OLD.accountId)
    OR EXISTS (SELECT 1 FROM legs l JOIN transactions t ON t.id = l.transactionId
      WHERE l.accountId = OLD.accountId AND t.kind = 'VALUATION')
  BEGIN SELECT RAISE(ABORT, 'Delete the Valuations and linked dividends before changing this Investment.'); END;
CREATE TRIGGER IF NOT EXISTS delete_investment_settings AFTER DELETE ON accounts BEGIN
  DELETE FROM investments WHERE accountId = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS clear_investment_favorite AFTER INSERT ON investments BEGIN
  DELETE FROM app_settings WHERE key = 'favoriteAccountId' AND CAST(value AS INTEGER) = NEW.accountId;
END;
CREATE TRIGGER IF NOT EXISTS clear_archived_favorite AFTER UPDATE OF archived ON accounts
  WHEN NEW.archived = 1 BEGIN
  DELETE FROM app_settings WHERE key = 'favoriteAccountId' AND CAST(value AS INTEGER) = NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS dividend_fits BEFORE INSERT ON investment_dividends
  WHEN NOT EXISTS (SELECT 1 FROM investments WHERE accountId = NEW.investmentAccountId)
    OR NOT EXISTS (
      SELECT 1 FROM transactions t JOIN legs l ON l.transactionId = t.id
      WHERE t.id = NEW.transactionId AND t.kind = 'INCOME' AND l.accountId IS NOT NULL
        AND l.accountId NOT IN (SELECT accountId FROM investments)
        AND l.accountId NOT IN (SELECT accountId FROM credit_cards))
  BEGIN SELECT RAISE(ABORT, 'A Dividend needs Income on a liquid destination Account.'); END;
CREATE TRIGGER IF NOT EXISTS delete_dividend_link AFTER DELETE ON transactions BEGIN
  DELETE FROM investment_dividends WHERE transactionId = OLD.id;
END;

-- Spending and income for reports. A reimbursement takes the Category of its Expense
-- and lowers spending in the month of its own date (ADR 0011).
DROP VIEW IF EXISTS report_transactions;
CREATE VIEW report_transactions AS
  SELECT t.id, l.accountId, t.date,
    CASE WHEN r.transactionId IS NULL THEN t.categoryId ELSE expense.categoryId END AS categoryId,
    CASE WHEN t.kind IN ('EXPENSE', 'REIMBURSEMENT') THEN -l.amountMinor END AS spendingMinor,
    CASE WHEN t.kind = 'INCOME' THEN l.amountMinor ELSE 0 END AS incomeMinor
  FROM transactions t
  JOIN legs l ON l.transactionId = t.id AND l.accountId IS NOT NULL
  LEFT JOIN reimbursements r ON r.transactionId = t.id
  LEFT JOIN transactions expense ON expense.id = r.expenseId
  WHERE t.kind IN ('EXPENSE', 'INCOME', 'REIMBURSEMENT') AND t.excludeFromReport = 0
    AND (t.kind <> 'REIMBURSEMENT' OR expense.excludeFromReport = 0);

DROP VIEW IF EXISTS split_share_progress;
CREATE VIEW split_share_progress AS
  SELECT expenseId, personId, amountMinor, paidMinor, MAX(0, amountMinor - paidMinor) AS leftMinor
  FROM (SELECT s.*, COALESCE((
    SELECT SUM(l.amountMinor) FROM reimbursements r
    JOIN legs l ON l.transactionId = r.transactionId AND l.accountId IS NOT NULL
    WHERE r.expenseId = s.expenseId AND r.personId = s.personId
  ), 0) AS paidMinor FROM split_shares s);
`;

type MainConnection = Connection & Pick<SQLiteDatabase, 'isInTransactionSync'>;

async function ensureArchivedColumn(db: MainConnection) {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(accounts)');
  if (!columns.some((column) => column.name === 'archived')) {
    await db.execAsync(
      'ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1))',
    );
  }
}

async function runExclusiveMigration(db: MainConnection, work: () => Promise<void>) {
  if (db.isInTransactionSync()) throw new Error('Run the migration outside a transaction.');
  await db.execAsync('BEGIN EXCLUSIVE');
  try {
    await work();
    await db.execAsync('COMMIT');
  } catch (error) {
    if (db.isInTransactionSync()) await db.execAsync('ROLLBACK');
    throw error;
  }
}

/** Rebuilds the kind constraint without deleting the children of any Transaction. */
async function migrateInvestments(db: MainConnection) {
  if (db.isInTransactionSync()) throw new Error('Run the migration outside a transaction.');
  try {
    await db.execAsync('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;');
    const foreignKeys = await db.getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys');
    if (foreignKeys?.foreign_keys !== 0) throw new Error('Could not turn foreign keys off.');
    await runExclusiveMigration(db, async () => {
      await db.execAsync(`
        DROP VIEW report_transactions;
        DROP VIEW split_share_progress;
        DROP TRIGGER leg_fits_on_insert;
        DROP TRIGGER leg_fits_on_update;
        ${transactionTable('new_transactions')}
        INSERT INTO new_transactions SELECT * FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE new_transactions RENAME TO transactions;`);
      await ensureArchivedColumn(db);
      await db.execAsync(`${legsSchema}
        PRAGMA user_version = ${LEGS_SCHEMA_VERSION};`);
      await clearInvalidCardPayers(db);
      await checkLedger(db);
    });
  } finally {
    await db.execAsync('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;');
  }
}

async function migrateArchivedAccounts(db: MainConnection) {
  await runExclusiveMigration(db, async () => {
    await ensureArchivedColumn(db);
    await db.execAsync(legsSchema);
    await db.execAsync(`PRAGMA user_version = ${LEGS_SCHEMA_VERSION}`);
  });
}

/**
 * Prepares the main connection. A new install gets the legs schema. Every start runs the
 * schema again, so that a changed trigger or view reaches the database.
 */
export async function openLedger(db: MainConnection) {
  await db.execAsync('PRAGMA foreign_keys = ON');
  let version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))!
    .user_version;
  if (version === 1) {
    await migrateInvestments(db);
    return;
  }
  if (version === 2) {
    await migrateArchivedAccounts(db);
    return;
  }
  if (version === 0) {
    await db.execAsync('BEGIN EXCLUSIVE');
    try {
      await db.execAsync(legsSchema);
      await db.execAsync(`PRAGMA user_version = ${LEGS_SCHEMA_VERSION}`);
      await db.execAsync('COMMIT');
    } catch (error) {
      if (db.isInTransactionSync()) await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  await db.execAsync(legsSchema);
}
