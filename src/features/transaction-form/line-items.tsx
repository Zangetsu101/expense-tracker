import { useState, type Dispatch, type SetStateAction } from 'react';
import { Text, View } from 'react-native';
import { Disclosure, FormButton, FormInput } from '@/components/form-controls';
import { formatLineItemAmount, parseLineItemAmount } from '@/lib/line-item-amount';
import { validateLineItems, type LineItem } from '@/lib/line-items.ts';
import { theme } from '@/theme';

export type ItemDraft = { id?: number; name: string; amount: string; quantity: string };

export function itemDrafts(items: LineItem[]): ItemDraft[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    amount: formatLineItemAmount(item.amountMinor),
    quantity: item.quantity?.toString() ?? '',
  }));
}

export function parseItems(drafts: ItemDraft[]) {
  const items = drafts.map((item) => ({
    id: item.id,
    name: item.name,
    amountMinor: parseLineItemAmount(item.amount),
    quantity: item.quantity.trim() === '' ? null : Number(item.quantity),
  }));
  validateLineItems(items);
  return items;
}

export function LineItemsBlock({
  items,
  setItems,
  disabled,
  initiallyOpen = false,
}: {
  items: ItemDraft[];
  setItems: Dispatch<SetStateAction<ItemDraft[]>>;
  disabled: boolean;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={{ gap: 10 }}>
      <Disclosure
        label="Line items"
        expanded={open}
        disabled={disabled}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <>
          {items.map((item, index) => (
            <View
              key={item.id ?? `new-${index}`}
              style={{
                gap: 10,
                padding: 12,
                backgroundColor: theme.colors.surface,
                borderRadius: theme.radius.group,
              }}
            >
              <Text style={{ color: theme.colors.muted }}>Line item {index + 1}</Text>
              <FormInput
                accessibilityLabel={`Line item ${index + 1} name`}
                placeholder="Name"
                value={item.name}
                editable={!disabled}
                onChangeText={(name) =>
                  setItems((current) =>
                    current.map((entry, i) => (i === index ? { ...entry, name } : entry)),
                  )
                }
              />
              <FormInput
                accessibilityLabel={`Line item ${index + 1} amount`}
                placeholder="Amount (major units)"
                value={item.amount}
                editable={!disabled}
                keyboardType="numbers-and-punctuation"
                onChangeText={(amount) =>
                  setItems((current) =>
                    current.map((entry, i) => (i === index ? { ...entry, amount } : entry)),
                  )
                }
              />
              <FormInput
                accessibilityLabel={`Line item ${index + 1} quantity`}
                placeholder="Quantity (optional)"
                value={item.quantity}
                editable={!disabled}
                keyboardType="decimal-pad"
                onChangeText={(quantity) =>
                  setItems((current) =>
                    current.map((entry, i) => (i === index ? { ...entry, quantity } : entry)),
                  )
                }
              />
              <FormButton
                label="Remove line item"
                accessibilityLabel={`Remove line item ${index + 1}`}
                variant="danger"
                disabled={disabled}
                onPress={() => setItems((current) => current.filter((_, i) => i !== index))}
              />
            </View>
          ))}
          <FormButton
            label="Add line item"
            variant="secondary"
            disabled={disabled}
            onPress={() =>
              setItems((current) => [...current, { name: '', amount: '', quantity: '' }])
            }
          />
        </>
      )}
    </View>
  );
}
