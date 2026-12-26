import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { personBalanceSummary } from '@/components/entry-choices';
import { FormButton, FormInput } from '@/components/form-controls';
import { chipLayoutTransition } from '@/components/motion';
import { pressableOpacity, theme } from '@/theme';
import { Label } from './blocks';
import { ChoicesSection, PeopleChoicesSkeleton } from './choices-section';
import { peopleQuery } from './queries';
import type { ShownPerson } from './split-expense';

const c = theme.colors;
const maxVisiblePeople = 4;
const styles = StyleSheet.create({
  grid: { gap: 8 },
  row: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1 },
});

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
      {!!detail && (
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
      )}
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
          const rows: ShownPerson[][] = [];
          for (let i = 0; i < visible.length; i += 2) {
            rows.push(visible.slice(i, i + 2));
          }
          return (
            <View style={{ gap: 10 }}>
              {rows.length > 0 && (
                <View style={styles.grid}>
                  {rows.map((pair, rowIndex) => (
                    <View key={rowIndex} style={styles.row}>
                      {pair.map((item) => (
                        <Animated.View
                          key={item.id}
                          layout={chipLayoutTransition}
                          style={styles.cell}
                        >
                          <PersonChip
                            item={item}
                            selected={item.id === personId}
                            detail={personBalanceSummary(
                              readyPeople.totals,
                              item.id,
                              currency ?? '',
                            )}
                            disabled={disabled}
                            onSelect={onSelect}
                          />
                        </Animated.View>
                      ))}
                      {pair.length === 1 && <View style={styles.cell} />}
                    </View>
                  ))}
                </View>
              )}
              {!matches.length && (
                <Text style={{ color: c.muted }}>
                  {search ? 'No matching people.' : 'No saved people.'}
                </Text>
              )}
              {canCreatePerson && (
                <Animated.View layout={chipLayoutTransition}>
                  <FormButton
                    label={`Add “${query.trim()}”`}
                    variant="secondary"
                    disabled={writePending}
                    onPress={() => {
                      onAddPerson(query);
                      onQuery('');
                    }}
                  />
                </Animated.View>
              )}
            </View>
          );
        }}
      </ChoicesSection>
    </View>
  );
}
