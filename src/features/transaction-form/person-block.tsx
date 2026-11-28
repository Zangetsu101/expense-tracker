import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { personBalanceSummary } from '@/components/entry-choices';
import { FormButton, FormInput } from '@/components/form-controls';
import { useClippedChips } from '@/components/use-clipped-chips';
import { pressableOpacity, theme } from '@/theme';
import { Label } from './blocks';
import { ChoicesSection, layoutTransition, PeopleChoicesSkeleton } from './choices-section';
import { peopleQuery } from './queries';
import type { ShownPerson } from './split-expense';

const AnimatedFormButton = Animated.createAnimatedComponent(FormButton);
const c = theme.colors;

function PersonChip({
  item,
  selected,
  detail,
  clipping,
  height,
  disabled,
  onSelect,
}: {
  item: ShownPerson;
  selected: boolean;
  detail: string;
  clipping: ReturnType<typeof useClippedChips>;
  height: number;
  disabled: boolean;
  onSelect: (person: ShownPerson) => void;
}) {
  const isPending = !!item.pending;
  return (
    <Animated.View
      layout={layoutTransition}
      style={{ maxWidth: '100%' }}
      onLayout={clipping.onLayout(item.id)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        accessibilityState={{ selected, disabled, busy: isPending }}
        {...clipping.accessibilityProps(item.id, disabled)}
        onPress={() => onSelect(item)}
        style={({ pressed }) => ({
          paddingHorizontal: 14,
          paddingVertical: 8,
          height,
          maxWidth: '100%',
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
          {isPending && (
            <ActivityIndicator size="small" color={selected ? c.onSelected : c.muted} />
          )}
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
    </Animated.View>
  );
}

export function PersonBlock({
  name,
  personId,
  people,
  searchDraft,
  currency,
  disabled,
  writePending = disabled,
  onSelect,
  onAddPerson,
}: {
  name?: string | null;
  personId?: number;
  people?: ShownPerson[];
  searchDraft?: { value: string; onChange: (query: string) => void };
  currency?: string;
  disabled: boolean;
  writePending?: boolean;
  onSelect: (person: ShownPerson) => void;
  onAddPerson?: (name: string) => void;
}) {
  const [localSearch, setLocalSearch] = useState('');
  const query = searchDraft?.value ?? localSearch;
  const onQuery = searchDraft?.onChange ?? setLocalSearch;
  const search = query.trim().toLocaleLowerCase();
  const { fontScale } = useWindowDimensions();
  const personChipHeight = 20 + 36 * fontScale;
  const peopleMaxHeight = personChipHeight * 2 + 8;
  const peopleClipping = useClippedChips(peopleMaxHeight);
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
          const canCreatePerson =
            onAddPerson &&
            !!search &&
            !choices.some((item) => item.name.toLocaleLowerCase() === search);
          return (
            <View style={{ gap: 10 }}>
              <Animated.View
                layout={layoutTransition}
                style={{
                  maxHeight: peopleMaxHeight,
                  overflow: 'hidden',
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                {matches.map((item) => (
                  <PersonChip
                    key={item.id}
                    item={item}
                    selected={item.id === personId}
                    detail={personBalanceSummary(readyPeople.totals, item.id, currency ?? '')}
                    clipping={peopleClipping}
                    height={personChipHeight}
                    disabled={disabled}
                    onSelect={onSelect}
                  />
                ))}
              </Animated.View>
              {!matches.length && (
                <Text style={{ color: c.muted }}>
                  {search ? 'No matching people.' : 'No saved people.'}
                </Text>
              )}
              {canCreatePerson && (
                <AnimatedFormButton
                  layout={layoutTransition}
                  label={`Add “${query.trim()}”`}
                  variant="secondary"
                  disabled={writePending}
                  onPress={() => onAddPerson(query)}
                />
              )}
            </View>
          );
        }}
      </ChoicesSection>
    </View>
  );
}
