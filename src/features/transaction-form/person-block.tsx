import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { personBalanceSummary } from '@/components/entry-choices';
import { ChipGroup } from '@/components/chip-group';
import { FormButton, FormInput } from '@/components/form-controls';
import { pressableOpacity, theme } from '@/theme';
import { Label } from './blocks';
import { ChoicesSection, PeopleChoicesSkeleton } from './choices-section';
import { peopleQuery } from './queries';
import type { ShownPerson } from './split-expense';

const c = theme.colors;
const maxVisiblePeople = 4;

function PersonChip({
  item,
  selected,
  detail,
  disabled,
  onSelect,
}: {
  item: ShownPerson;
  selected: boolean;
  detail: string;
  disabled: boolean;
  onSelect: (person: ShownPerson) => void;
}) {
  const isPending = !!item.pending;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.name}
      accessibilityState={{ selected, disabled, busy: isPending }}
      disabled={disabled}
      onPress={() => onSelect(item)}
      style={({ pressed }) => ({
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 14,
        backgroundColor: selected ? c.selected : c.surface,
        opacity: pressableOpacity(
          { disabled, pressed: pressed || isPending },
          { disabled: 0.45, pressed: 0.7 },
        ),
        gap: 4,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text
          numberOfLines={1}
          style={{
            color: c.text,
            fontSize: 15,
            lineHeight: 20,
            fontWeight: selected ? '700' : '500',
            flexShrink: 1,
          }}
        >
          {item.name}
        </Text>
        {isPending && <ActivityIndicator size="small" color={selected ? c.onSelected : c.muted} />}
      </View>
      <Text
        numberOfLines={1}
        style={{
          color: selected ? c.onSelected : c.muted,
          fontSize: 12,
          lineHeight: 16,
        }}
      >
        {detail}
      </Text>
    </Pressable>
  );
}

export function PersonBlock({
  name,
  personId,
  people,
  query,
  onQuery,
  currency,
  disabled,
  writePending = disabled,
  onSelect,
  onAddPerson,
}: {
  name?: string | null;
  personId?: number;
  people?: ShownPerson[];
  query: string;
  onQuery: (query: string) => void;
  currency?: string;
  disabled: boolean;
  writePending?: boolean;
  onSelect: (person: ShownPerson) => void;
  onAddPerson?: (name: string) => void;
}) {
  const search = query.trim().toLocaleLowerCase();
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 10 }}>
        <Label>{`With ${name ?? 'a person'}`}</Label>
        <FormInput
          accessibilityLabel="Search people"
          placeholder={onAddPerson ? 'Find or add a person' : 'Find a person'}
          value={query}
          onChangeText={onQuery}
          editable={!disabled}
        />
      </View>
      <ChoicesSection options={peopleQuery()} label="people" pending={<PeopleChoicesSkeleton />}>
        {(readyPeople) => {
          const choices = people ?? readyPeople.people;
          const matches = choices.filter((item) => item.name.toLocaleLowerCase().includes(search));
          const selectedIndex =
            personId === undefined ? -1 : matches.findIndex((item) => item.id === personId);
          const visible =
            selectedIndex >= maxVisiblePeople
              ? [...matches.slice(0, maxVisiblePeople - 1), matches[selectedIndex]]
              : matches.slice(0, maxVisiblePeople);
          const canCreatePerson =
            onAddPerson &&
            !!search &&
            !choices.some((item) => item.name.toLocaleLowerCase() === search);
          return (
            <ChipGroup columns={2} gap={8} disabled={disabled}>
              <View style={{ gap: 10 }}>
                {visible.length > 0 && (
                  <ChipGroup.List testID="person-chips">
                    {visible.map((item) => (
                      <ChipGroup.Item key={item.id} id={item.id} testID={`person-chip-${item.id}`}>
                        <PersonChip
                          item={item}
                          selected={item.id === personId}
                          detail={personBalanceSummary(readyPeople.totals, item.id, currency ?? '')}
                          disabled={disabled}
                          onSelect={onSelect}
                        />
                      </ChipGroup.Item>
                    ))}
                  </ChipGroup.List>
                )}
                {!matches.length && (
                  <Text style={{ color: c.muted }}>
                    {search ? 'No matching people.' : 'No saved people.'}
                  </Text>
                )}
                {canCreatePerson && (
                  <ChipGroup.Footer>
                    <FormButton
                      label={`Add “${query.trim()}”`}
                      variant="secondary"
                      disabled={writePending}
                      onPress={() => {
                        onAddPerson(query);
                        onQuery('');
                      }}
                    />
                  </ChipGroup.Footer>
                )}
              </View>
            </ChipGroup>
          );
        }}
      </ChoicesSection>
    </View>
  );
}
