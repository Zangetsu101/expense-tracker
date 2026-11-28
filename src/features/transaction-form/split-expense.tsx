import { useState, type Dispatch, type SetStateAction } from 'react';
import { ActivityIndicator, Alert, Keyboard, Text, View } from 'react-native';
import { ChoiceChip } from '@/components/entry-choices';
import { Disclosure, FormButton, FormInput } from '@/components/form-controls';
import type { Person } from '@/lib/lending';
import { formatBalance } from '@/lib/transaction-format';
import { evenSplitShares } from '@/lib/reimbursements';
import { theme } from '@/theme';
import { ChoicesSection, PeopleChoicesSkeleton } from './choices-section';
import { peopleQuery } from './queries';

const c = theme.colors;
export type SplitDraft = { people: Person[]; amounts: Partial<Record<number, number>> };

export function splitDraftShares(draft: SplitDraft) {
  return draft.people.map(({ id }) => ({
    personId: id,
    amountMinor: draft.amounts[id] ?? 0,
  }));
}

export type ShownPerson = Person & { pending?: true };

export function withPendingPerson(people: readonly ShownPerson[], person: Person): ShownPerson[] {
  return [
    ...people.filter((item) => item.id !== person.id),
    { ...person, pending: true as const },
  ].sort((a, b) => a.name.localeCompare(b.name));
}

export function removeSplitPerson(draft: SplitDraft, personId: number): SplitDraft {
  const hasPerson = draft.people.some((person) => person.id === personId);
  const hasAmount = draft.amounts[personId] !== undefined;
  if (!hasPerson && !hasAmount) return draft;
  const amounts = { ...draft.amounts };
  delete amounts[personId];
  return {
    amounts,
    people: draft.people.filter((person) => person.id !== personId),
  };
}

function ShareField({
  name,
  amount,
  disabled,
  onChange,
}: {
  name: string;
  amount: number;
  disabled: boolean;
  onChange: (amount: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const formatted = (amount / 100).toFixed(2);
  return (
    <FormInput
      accessibilityLabel={`Share for ${name}`}
      inputMode="decimal"
      value={editing ?? formatted}
      editable={!disabled}
      selectTextOnFocus
      onBlur={() => setEditing(null)}
      onChangeText={(value) => {
        const normalized = value.replace(',', '.');
        if (!/^\d*(?:\.\d{0,2})?$/.test(normalized)) return;
        const [whole, fraction = ''] = normalized.split('.');
        const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
        if (!Number.isSafeInteger(minor)) return;
        setEditing(value);
        onChange(minor);
      }}
      style={{ minWidth: 96, textAlign: 'right', borderColor: c.line }}
    />
  );
}

export function SplitExpense({
  draft,
  amount,
  currency,
  disabled,
  people,
  onChange,
  onAddPerson,
  paid,
}: {
  draft: SplitDraft;
  amount: number;
  currency?: string;
  disabled: boolean;
  people?: ShownPerson[];
  onChange: Dispatch<SetStateAction<SplitDraft>>;
  onAddPerson?: (name: string) => void;
  paid?: ReadonlyMap<number, number>;
}) {
  const [open, setOpen] = useState(draft.people.length > 0);
  const [search, setSearch] = useState('');
  const shares = splitDraftShares(draft);
  const yours = amount - shares.reduce((total, share) => total + share.amountMinor, 0);
  const money = (minor: number) => formatBalance(minor, currency ?? 'BDT');
  const needle = search.trim().toLocaleLowerCase();
  const pendingId = people?.find((person) => person.pending)?.id;
  function toggle(person: Person) {
    if (paid?.has(person.id)) {
      Alert.alert(
        'Person has linked reimbursements',
        'Remove the links before removing this person.',
      );
      return;
    }
    onChange((current) => {
      const amounts = { ...current.amounts };
      delete amounts[person.id];
      return {
        amounts,
        people: current.people.some(({ id }) => id === person.id)
          ? current.people.filter(({ id }) => id !== person.id)
          : [...current.people, person],
      };
    });
  }
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: c.muted, fontSize: 12 }}>Split · optional</Text>
      <Disclosure
        expanded={open}
        disabled={disabled}
        label={
          open || !draft.people.length
            ? 'Split with people'
            : `With ${draft.people.map((p) => p.name).join(', ')} · your share ${money(yours)}`
        }
        onPress={() => setOpen(!open)}
      />
      {open && (
        <>
          <FormInput
            accessibilityLabel={onAddPerson ? 'Find or add a person' : 'Find a person'}
            placeholder={onAddPerson ? 'Find or add a person' : 'Find a person'}
            value={search}
            onChangeText={setSearch}
            editable={!disabled}
          />
          <ChoicesSection
            options={peopleQuery()}
            label="people"
            pending={<PeopleChoicesSkeleton />}
          >
            {(data) => {
              const choices: ShownPerson[] = people ?? data.people;
              return (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {choices
                    .filter((person) => person.name.toLocaleLowerCase().includes(needle))
                    .map((person) => (
                      <ChoiceChip
                        key={person.id}
                        label={person.name}
                        detail={paid?.has(person.id) ? 'Locked' : undefined}
                        disabled={disabled}
                        pending={person.pending}
                        selected={draft.people.some(({ id }) => id === person.id)}
                        onPress={() => toggle({ id: person.id, name: person.name })}
                      />
                    ))}
                  {onAddPerson &&
                    !!needle &&
                    !choices.some((person) => person.name.toLocaleLowerCase() === needle) && (
                      <ChoiceChip
                        label={`Add “${search.trim()}”`}
                        disabled={disabled || pendingId !== undefined}
                        onPress={() => {
                          onAddPerson(search);
                          setSearch('');
                        }}
                      />
                    )}
                </View>
              );
            }}
          </ChoicesSection>
          {draft.people.length ? (
            <>
              <FormButton
                label="Split evenly"
                variant="secondary"
                disabled={disabled}
                onPress={() => {
                  Keyboard.dismiss();
                  onChange((current) => ({
                    ...current,
                    amounts: Object.fromEntries(
                      evenSplitShares(
                        amount,
                        current.people.map(({ id }) => id),
                      ).map(({ personId, amountMinor }) => [personId, amountMinor]),
                    ),
                  }));
                }}
              />
              <View style={{ backgroundColor: c.surface, paddingHorizontal: 14, borderRadius: 14 }}>
                {shares.map((share, index) => {
                  const person = draft.people[index];
                  const isPending = person.id === pendingId;
                  return (
                    <View
                      key={person.name.toLocaleLowerCase()}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        paddingVertical: 8,
                        borderBottomWidth: 1,
                        borderColor: c.line,
                      }}
                    >
                      <View
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          opacity: isPending ? 0.7 : 1,
                        }}
                      >
                        <Text style={{ color: c.text, flexShrink: 1 }}>{person.name}</Text>
                        {isPending && <ActivityIndicator size="small" color={c.muted} />}
                      </View>
                      <ShareField
                        name={person.name}
                        amount={share.amountMinor}
                        disabled={disabled}
                        onChange={(minor) =>
                          onChange((current) =>
                            current.people.some((item) => item.id === share.personId)
                              ? {
                                  ...current,
                                  amounts: { ...current.amounts, [share.personId]: minor },
                                }
                              : current,
                          )
                        }
                      />
                    </View>
                  );
                })}
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    paddingVertical: 14,
                  }}
                >
                  <Text style={{ color: c.muted }}>You</Text>
                  <Text style={{ color: yours < 0 ? c.warning : c.muted }}>{money(yours)}</Text>
                </View>
              </View>
              {yours < 0 && (
                <Text accessibilityRole="alert" style={{ color: c.warning }}>
                  The shares are {money(-yours)} more than the expense.
                </Text>
              )}
              {shares.map(({ personId, amountMinor }, index) => {
                const reimbursed = paid?.get(personId) ?? 0;
                return (
                  reimbursed > amountMinor && (
                    <Text key={personId} accessibilityRole="alert" style={{ color: c.warning }}>
                      {draft.people[index].name} already paid {money(reimbursed)}. This is{' '}
                      {money(reimbursed - amountMinor)} more than their share.
                    </Text>
                  )
                );
              })}
            </>
          ) : (
            <Text style={{ color: c.muted }}>Pick people to split with.</Text>
          )}
        </>
      )}
    </View>
  );
}
