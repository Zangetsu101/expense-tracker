import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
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

export function AddLineItemButton({
  disabled,
  setItems,
}: {
  disabled: boolean;
  setItems: Dispatch<SetStateAction<ItemDraft[]>>;
}) {
  return (
    <FormButton
      label="Add line item"
      variant="secondary"
      disabled={disabled}
      onPress={() => setItems((current) => [...current, { name: '', amount: '', quantity: '' }])}
    />
  );
}

export function LineItemsBlock({
  items,
  setItems,
  disabled,
  initiallyOpen = false,
  children,
}: {
  items: ItemDraft[];
  setItems: Dispatch<SetStateAction<ItemDraft[]>>;
  disabled: boolean;
  initiallyOpen?: boolean;
  children?: ReactNode;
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
            <LineItemFields
              key={item.id ?? `new-${index}`}
              number={index + 1}
              item={item}
              disabled={disabled}
              onChange={(field) =>
                setItems((current) =>
                  current.map((entry, i) => (i === index ? { ...entry, ...field } : entry)),
                )
              }
              onRemove={() => setItems((current) => current.filter((_, i) => i !== index))}
            />
          ))}
          {children}
        </>
      )}
    </View>
  );
}

function LineItemFields({
  number,
  item,
  disabled,
  onChange,
  onRemove,
}: {
  number: number;
  item: ItemDraft;
  disabled: boolean;
  onChange: (field: Partial<Omit<ItemDraft, 'id'>>) => void;
  onRemove: () => void;
}) {
  return (
    <View
      style={{
        gap: 10,
        padding: 12,
        backgroundColor: theme.colors.surface,
        borderRadius: theme.radius.group,
      }}
    >
      <Text style={{ color: theme.colors.muted }}>Line item {number}</Text>
      <FormInput
        accessibilityLabel={`Line item ${number} name`}
        placeholder="Name"
        value={item.name}
        editable={!disabled}
        onChangeText={(name) => onChange({ name })}
      />
      <FormInput
        accessibilityLabel={`Line item ${number} amount`}
        placeholder="Amount (major units)"
        value={item.amount}
        editable={!disabled}
        keyboardType="numbers-and-punctuation"
        onChangeText={(amount) => onChange({ amount })}
      />
      <FormInput
        accessibilityLabel={`Line item ${number} quantity`}
        placeholder="Quantity (optional)"
        value={item.quantity}
        editable={!disabled}
        keyboardType="decimal-pad"
        onChangeText={(quantity) => onChange({ quantity })}
      />
      <FormButton
        label="Remove line item"
        accessibilityLabel={`Remove line item ${number}`}
        variant="danger"
        disabled={disabled}
        onPress={onRemove}
      />
    </View>
  );
}
