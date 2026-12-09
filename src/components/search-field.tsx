import { Pressable, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { theme } from '@/theme';

const colors = theme.colors;

/**
 * A rounded search field. Clear empties it. The icon at the end opens more filters, with a
 * badge that counts the filters in use.
 */
export function SearchField({
  value,
  placeholder,
  label = placeholder,
  filterLabel = 'More filters',
  filterCount = 0,
  onChange,
  onOpenFilters,
}: {
  value: string;
  placeholder: string;
  label?: string;
  filterLabel?: string;
  filterCount?: number;
  onChange: (text: string) => void;
  onOpenFilters: () => void;
}) {
  const filtered = filterCount > 0;
  return (
    <View
      style={{
        minHeight: 48,
        borderRadius: 24,
        backgroundColor: colors.surface,
        paddingLeft: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <SymbolView
        name={{ ios: 'magnifyingglass', android: 'search' }}
        size={20}
        tintColor={colors.muted}
      />
      <TextInput
        accessibilityRole="search"
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        value={value}
        onChangeText={onChange}
        returnKeyType="search"
        autoCorrect={false}
        style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 15, paddingVertical: 12 }}
      />
      {value !== '' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange('')}
          style={{ width: 40, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
        >
          <SymbolView
            name={{ ios: 'xmark.circle.fill', android: 'close' }}
            size={18}
            tintColor={colors.muted}
          />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={filtered ? `${filterLabel}, ${filterCount} in use` : filterLabel}
        onPress={onOpenFilters}
        style={{ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: filtered ? colors.selectedTint : undefined,
          }}
        >
          <SymbolView
            name={{ ios: 'line.3.horizontal.decrease', android: 'filter_list' }}
            size={20}
            tintColor={filtered ? colors.accent : colors.muted}
          />
          {filtered && (
            <View
              style={{
                position: 'absolute',
                top: -2,
                right: -2,
                minWidth: 17,
                height: 17,
                borderRadius: 9,
                paddingHorizontal: 4,
                backgroundColor: colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.background, fontSize: 11, fontWeight: '800' }}>
                {filterCount}
              </Text>
            </View>
          )}
        </View>
      </Pressable>
    </View>
  );
}
