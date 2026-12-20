/** The size of an area of chips that wrap into rows and clip the rows after `rows`. */
export type ChipArea = { rowWidth: number; gap: number; rows: number };

export type FitChipsResult<T> = {
  visible: T[];
  missing: T[];
};

/**
 * Packs chips into rows, leaving at least 1 point of free space in each row so a rounding error
 * in layout cannot wrap a chip to a later row than this function gives.
 */
function packPrefix<T>(
  ids: readonly T[],
  widths: ReadonlyMap<T, number>,
  { rowWidth, gap, rows }: ChipArea,
): { fitted: T[]; overflowed: boolean; firstMissingIndex: number | null } {
  const fitted: T[] = [];
  let row = 0;
  let x = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const rawWidth = widths.get(id);
    if (rawWidth === undefined) {
      return { fitted, overflowed: false, firstMissingIndex: i };
    }
    const width = Math.min(rawWidth, rowWidth);
    if (x > 0 && x + width > rowWidth - 1) {
      row++;
      x = 0;
    }
    if (row >= rows) {
      return { fitted, overflowed: true, firstMissingIndex: null };
    }
    fitted.push(id);
    x += width + gap;
  }
  return { fitted, overflowed: false, firstMissingIndex: null };
}

function fitsAll<T>(ids: readonly T[], widths: ReadonlyMap<T, number>, area: ChipArea): boolean {
  const result = packPrefix(ids, widths, area);
  return result.firstMissingIndex === null && !result.overflowed;
}

export function fitChips<T>(
  ids: readonly T[],
  selectedId: T | undefined,
  widths: ReadonlyMap<T, number>,
  area: ChipArea,
): FitChipsResult<T> {
  const { fitted, overflowed, firstMissingIndex } = packPrefix(ids, widths, area);
  if (firstMissingIndex !== null) {
    const missing = ids.slice(firstMissingIndex).filter((id) => !widths.has(id));
    return { visible: fitted, missing };
  }
  if (
    !overflowed ||
    selectedId === undefined ||
    fitted.includes(selectedId) ||
    !ids.includes(selectedId)
  ) {
    return { visible: fitted, missing: [] };
  }
  if (!widths.has(selectedId)) {
    return { visible: fitted, missing: [selectedId] };
  }
  for (let at = fitted.length; at >= 0; at--) {
    const candidate = [...fitted.slice(0, at), selectedId];
    if (fitsAll(candidate, widths, area)) {
      return { visible: candidate, missing: [] };
    }
  }
  return { visible: [selectedId], missing: [] };
}
