import { use, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cardHistoryQuery } from '@/lib/account-queries';
import { createAccount, updateAccount, type ManagedAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { useWrite } from '@/lib/use-write';
import { formFromAccount, inputFromForm, type AccountForm } from './account-draft';
import { cardDayNotes } from './card-day-notes';
import { AddAccountSheet } from './view';

const emptyForm: AccountForm = { name: '', currencyCode: '', openingBalance: '0', kind: 'LIQUID' };

export function useAccountSheet(
  accounts: ManagedAccount[],
  options?: {
    onArchive?: (account: ManagedAccount) => void;
    onDelete?: (account: ManagedAccount) => void;
  },
) {
  const today = epochDay(use(QueryTimeContext));
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<ManagedAccount | null>(null);
  const [sheet, setSheet] = useState(false);
  const write = useWrite();

  function save() {
    write.run(
      async () => {
        const input = inputFromForm(form);
        if (form.id) await updateAccount(form.id, input);
        else await createAccount(input);
      },
      () => {
        setForm(emptyForm);
        setEditing(null);
        setSheet(false);
      },
    );
  }
  function edit(account: ManagedAccount) {
    setEditing(account);
    setForm(formFromAccount(account));
    write.clearError();
    setSheet(true);
  }
  function add() {
    setEditing(null);
    setForm(emptyForm);
    write.clearError();
    setSheet(true);
  }
  const { data: history } = useQuery({
    ...cardHistoryQuery(editing?.id ?? 0, today),
    enabled: editing?.kind === 'CREDIT_CARD',
  });
  const dayNotes =
    history && form.kind === 'CREDIT_CARD' ? cardDayNotes(history, form.card, today) : undefined;
  const onArchive =
    editing && !editing.archived && options?.onArchive
      ? () => {
          const target = editing;
          setSheet(false);
          options.onArchive?.(target);
        }
      : undefined;
  const onDelete =
    editing && editing.isDeletable && options?.onDelete
      ? () => {
          const target = editing;
          setSheet(false);
          options.onDelete?.(target);
        }
      : undefined;
  return {
    pending: write.pending,
    edit,
    add,
    sheet: sheet && (
      <AddAccountSheet
        accounts={accounts}
        form={form}
        dayNotes={dayNotes}
        onChange={setForm}
        pending={write.pending}
        error={write.error}
        onSave={save}
        onArchive={onArchive}
        onDelete={onDelete}
        onClose={() => setSheet(false)}
      />
    ),
  };
}
