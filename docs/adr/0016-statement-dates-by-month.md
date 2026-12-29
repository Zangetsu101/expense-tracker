# 0016 — Statement dates by month

## Status

Accepted. This decision replaces the rule in ADR 0009 that one statement day gives all statement dates. The Bill amount still comes from recorded history.

## Context

A Bill came from the current statement day only. A new statement day changed the last closed statement too. It could open a settled Bill again, or show an old Bill as overdue. An issuer can also move the statement of one month, and the user could not record that.

## Decision

A Credit Card has one statement for each calendar month. Its Statement date and Due date come from the usual days, and the user can change the dates of one month.

A closed statement keeps its dates. A new statement day or due day starts from the next statement. A first statement day or a first due day applies to all months, because the closed statements had no such day.

- `credit_cards` keeps the current usual days. `card_earlier_days` stores the usual days that the card had before a month.
- `card_changed_statements` stores only the dates that differ from the usual ones. So a statement that the user did not change follows a new usual day.
- Statements stay in date order. A new statement day waits for a later month when it would put two statements in the wrong order.
- If a changed due date is not after its statement date, the card uses the usual due date and removes the change.
- After a change of the usual days, a changed date that is equal to the usual date is removed.

Export writes backup schema version 4 when a card has such rows. Version 4 extends v3 from ADR 0015 with `cardEarlierDays` and `cardChangedStatements`. Restore reads v1 to v4. Other ledgers still export v2 or v3.

## Considered options

- Store the date of each closed statement. Then a wrong usual day stays in all old statements, and a card with imported history has no dates to store.
- Ask the user for the date of each month. Then a month that the user forgets has no Bill and no overdue warning.

## Consequences

An app before this change refuses a v4 backup with "Unsupported backup schema version". The new tables use `IF NOT EXISTS`, so the database version does not change.
