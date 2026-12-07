import { useState, useTransition } from 'react';
import { createAccount, updateAccount, type ManagedAccount } from '@/lib/accounts';
import { formFromAccount, inputFromForm, type AccountForm } from './account-draft';
import { AddAccountSheet } from './view';

const emptyForm: AccountForm = { name: '', currencyCode: '', openingBalance: '0', kind: 'LIQUID' };

export function useAccountSheet(
  accounts: ManagedAccount[],
  options?: {
    onArchive?: (account: ManagedAccount) => void;
    onDelete?: (account: ManagedAccount) => void;
  },
) {
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<ManagedAccount | null>(null);
  const [sheet, setSheet] = useState(false);
  const [pending, startSave] = useTransition();
  const [formError, setFormError] = useState<string>();

  function save() {
    if (pending) return;
    setFormError(undefined);
    startSave(async () => {
      try {
        const input = inputFromForm(form);
        if (form.id) await updateAccount(form.id, input);
        else await createAccount(input);
        setForm(emptyForm);
        setEditing(null);
        setSheet(false);
      } catch (error) {
        setFormError(String(error));
      }
    });
  }
  function edit(account: ManagedAccount) {
    setEditing(account);
    setForm(formFromAccount(account));
    setFormError(undefined);
    setSheet(true);
  }
  function add() {
    setEditing(null);
    setForm(emptyForm);
    setFormError(undefined);
    setSheet(true);
  }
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
    pending,
    edit,
    add,
    sheet: sheet && (
      <AddAccountSheet
        accounts={accounts}
        form={form}
        onChange={setForm}
        pending={pending}
        error={formError}
        onSave={save}
        onArchive={onArchive}
        onDelete={onDelete}
        onClose={() => setSheet(false)}
      />
    ),
  };
}
