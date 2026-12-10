import assert from 'node:assert/strict';

/** Returns `value`, or fails the test when it is `null` or `undefined`. */
export function required<T>(value: T, what = 'value'): NonNullable<T> {
  if (value === null || value === undefined) assert.fail(`Expected a ${what}, but got ${value}.`);
  return value;
}

/** Returns `value`, or fails the test when it is missing or its kind is not `kind`. */
export function requiredKind<T extends { kind: string }, K extends T['kind']>(
  value: T | null | undefined,
  kind: K,
): Extract<T, { kind: K }> {
  const found = required(value, kind);
  const hasKind = (item: T): item is Extract<T, { kind: K }> => item.kind === kind;
  assert.ok(hasKind(found), `Expected the kind ${kind}, but got ${found.kind}.`);
  return found;
}
