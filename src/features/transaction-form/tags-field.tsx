import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ChoiceChip } from '@/components/entry-choices';
import {
  commitTagText,
  isNewTag,
  removeTag,
  replaceTag,
  tagHint,
  typeTagText,
  type TagCount,
  type TagEntry,
  type TagHint,
} from '@/lib/tag-entry';
import { tagCountsQuery } from '@/lib/tag-queries';
import { pressableOpacity, theme } from '@/theme';

const c = theme.colors;
/** The row under the field keeps this height in every state, so that the form does not move. */
const hintRowHeight = 44;
/** A suggested tag is at most this wide. A longer name ends with "…". */
const suggestionWidth = 110;
const noTags: TagCount[] = [];

/** A tag in the field. A tag that does not exist yet has a "new" badge. */
function TagChip({
  name,
  isNew,
  disabled,
  onRemove,
}: {
  name: string;
  isNew: boolean;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        maxWidth: '100%',
        minHeight: 30,
        paddingLeft: 10,
        paddingRight: 2,
        borderRadius: 14,
        backgroundColor: c.raised,
      }}
    >
      <Text numberOfLines={1} style={{ color: c.text, fontSize: 14, flexShrink: 1 }}>
        <Text style={{ color: c.muted }}>#</Text>
        {name}
      </Text>
      {isNew && (
        <Text
          accessibilityLabel="new tag"
          style={{
            marginLeft: 6,
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: 6,
            overflow: 'hidden',
            fontSize: 11,
            fontWeight: '700',
            color: c.warning,
            backgroundColor: 'rgba(244,201,152,0.16)',
          }}
        >
          new
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${name}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onRemove}
        hitSlop={10}
        style={{ width: 26, height: 26, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ color: c.muted, fontSize: 13 }}>✕</Text>
      </Pressable>
    </View>
  );
}

/** A tag in the row under the field. A tap adds it as a chip. */
function SuggestionChip({
  tag,
  disabled,
  onAdd,
}: {
  tag: TagCount;
  disabled: boolean;
  onAdd: (name: string) => void;
}) {
  return (
    <View style={{ maxWidth: suggestionWidth, flexShrink: 1 }}>
      <ChoiceChip
        label={`#${tag.name}`}
        lines={1}
        disabled={disabled}
        onPress={() => onAdd(tag.name)}
      />
    </View>
  );
}

function HintText({ children }: { children: string }) {
  return (
    <Text numberOfLines={1} style={{ flexShrink: 1, color: c.muted, fontSize: 13 }}>
      {children}
    </Text>
  );
}

/** The row under the field: suggested tags, or a message about the typed text. */
function TagHintRow({
  hint,
  disabled,
  onAdd,
  onFix,
}: {
  hint: TagHint;
  disabled: boolean;
  onAdd: (name: string) => void;
  onFix: (index: number, name: string) => void;
}) {
  if (hint.kind === 'tags')
    return hint.tags.map((tag) => (
      <SuggestionChip key={tag.id} tag={tag} disabled={disabled} onAdd={onAdd} />
    ));
  if (hint.kind === 'new') return <HintText>{`Enter adds “${hint.name}” as a new tag.`}</HintText>;
  if (hint.kind === 'nearMatch')
    return (
      <>
        <Text style={{ color: c.muted, fontSize: 13 }}>Did you mean</Text>
        <SuggestionChip tag={hint.tag} disabled={disabled} onAdd={onAdd} />
      </>
    );
  return (
    <>
      <View style={{ flex: 1, minWidth: 0 }}>
        <HintText>{`“${hint.name}” is new.`}</HintText>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Use #${hint.tag.name}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => onFix(hint.index, hint.tag.name)}
        style={({ pressed }) => ({
          maxWidth: '60%',
          minHeight: 36,
          justifyContent: 'center',
          paddingHorizontal: 12,
          borderRadius: 14,
          backgroundColor: c.selected,
          opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.45, pressed: 0.65 }),
        })}
      >
        <Text numberOfLines={1} style={{ color: c.onSelected, fontWeight: '600', fontSize: 13 }}>
          {`Use #${hint.tag.name}`}
        </Text>
      </Pressable>
    </>
  );
}

/** The space between the row under the field and the bottom of the visible form. */
const keyboardGap = 12;

/** The ScrollView of a form, and its visible height. The height changes when the keyboard opens. */
export type FormScroll = {
  ref: (node: ComponentRef<typeof ScrollView> | null) => void;
  getScroll: () => ComponentRef<typeof ScrollView> | null;
  onLayout: (event: LayoutChangeEvent) => void;
  subscribe: (listener: () => void) => () => void;
};

/** Gives a form the ref and the `onLayout` for its ScrollView, so that `TagsField` can scroll it. */
export function useFormScroll(): FormScroll {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const height = useRef(0);
  const listeners = useRef(new Set<() => void>());
  const [form] = useState<FormScroll>(() => ({
    ref(node) {
      scroll.current = node;
    },
    getScroll: () => scroll.current,
    onLayout(event: LayoutChangeEvent) {
      const next = event.nativeEvent.layout.height;
      if (next === height.current) return;
      height.current = next;
      for (const listener of listeners.current) listener();
    },
    subscribe(listener: () => void) {
      listeners.current.add(listener);
      return () => {
        listeners.current.delete(listener);
      };
    },
  }));
  return form;
}

/**
 * While `active` and the keyboard is open, scrolls the form so that all of `field` shows above
 * the keyboard. The form itself only scrolls the focused text input into view, and the row
 * under the input is part of the field. It checks again when the form gets shorter for the
 * keyboard, and when the field gets taller for a new line of chips.
 */
function useAboveKeyboard(
  form: FormScroll | undefined,
  field: RefObject<ComponentRef<typeof View> | null>,
  fieldHeight: number,
  active: boolean,
) {
  const [layoutVersion, setLayoutVersion] = useState(0);
  useEffect(() => {
    if (!active || !form) return;
    return form.subscribe(() => setLayoutVersion((version) => version + 1));
  }, [active, form]);
  useEffect(() => {
    const scroll = form?.getScroll();
    const content = scroll?.getInnerViewRef();
    if (!active || !scroll || !content || !Keyboard.isVisible()) return;
    // The measures are asynchronous. A blur or a new layout cancels the scroll.
    let cancelled = false;
    scroll.measureInWindow((_left, scrollTop, _width, visibleHeight) =>
      field.current?.measureInWindow((_x, fieldTop, _w, height) => {
        const hidden = fieldTop + height + keyboardGap - (scrollTop + visibleHeight);
        if (cancelled || hidden <= 0) return;
        field.current?.measureLayout(content, (_l, contentTop) => {
          if (cancelled) return;
          scroll.scrollTo({ y: contentTop + height + keyboardGap - visibleHeight, animated: true });
        });
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [active, field, fieldHeight, form, layoutVersion]);
}

/**
 * Each tag is a chip. A comma, Enter or a suggestion adds a chip. ✕ removes its chip, and
 * Backspace in an empty field removes the last chip. A fixed row under the field always
 * shows tags or a message about the typed text. With `form`, the form scrolls the
 * field and its row above the keyboard, so that you can see the row while you type.
 */
export function TagsField({
  value,
  disabled,
  form,
  onChange,
}: {
  value: TagEntry;
  disabled: boolean;
  form?: FormScroll;
  onChange: (entry: TagEntry) => void;
}) {
  // The badges and the suggestions wait for the tags. The field works without them.
  const { data: tags = noTags, isSuccess } = useQuery(tagCountsQuery());
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const field = useRef<ComponentRef<typeof View>>(null);
  const [focused, setFocused] = useState(false);
  const [fieldHeight, setFieldHeight] = useState(0);
  useAboveKeyboard(form, field, fieldHeight, focused);
  const hint = tagHint(value, tags);
  const add = (name: string) => {
    onChange(commitTagText({ ...value, text: name }, tags));
    input.current?.focus();
  };
  return (
    <View
      ref={field}
      onLayout={(event) => setFieldHeight(event.nativeEvent.layout.height)}
      style={{ gap: 8 }}
    >
      <Text style={{ color: c.muted, fontSize: 12 }}>Tags · optional</Text>
      <Pressable
        accessible={false}
        disabled={disabled}
        onPress={() => input.current?.focus()}
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 6,
          minHeight: theme.controlHeight,
          paddingHorizontal: theme.spacing.md,
          paddingVertical: 6,
          borderWidth: 1,
          borderColor: focused ? c.selected : c.line,
          borderRadius: theme.radius.control,
          borderCurve: 'continuous',
        }}
      >
        {value.names.map((name, index) => (
          <TagChip
            key={name}
            name={name}
            isNew={isSuccess && isNewTag(name, tags)}
            disabled={disabled}
            onRemove={() => onChange(removeTag(value, index))}
          />
        ))}
        <TextInput
          ref={input}
          accessibilityLabel="Add a tag"
          placeholder={value.names.length ? '' : 'Add a tag'}
          placeholderTextColor={c.muted}
          selectionColor={c.accent}
          value={value.text}
          editable={!disabled}
          autoCapitalize="none"
          autoCorrect={false}
          submitBehavior="submit"
          returnKeyType="done"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={(text) => onChange(typeTagText(value, text, tags))}
          onSubmitEditing={() => onChange(commitTagText(value, tags))}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key === 'Backspace' && !value.text && value.names.length)
              onChange(removeTag(value, value.names.length - 1));
          }}
          style={{
            flexGrow: 1,
            minWidth: 80,
            minHeight: 34,
            paddingVertical: 4,
            color: c.text,
            fontSize: theme.type.body,
          }}
        />
      </Pressable>
      <View
        style={{
          height: hintRowHeight,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          overflow: 'hidden',
        }}
      >
        <TagHintRow
          hint={hint}
          disabled={disabled}
          onAdd={add}
          onFix={(index, name) => onChange(replaceTag(value, index, name))}
        />
      </View>
    </View>
  );
}
