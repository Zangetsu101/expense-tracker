/** The size of an area of chips that wrap into rows and clip the rows after `rows`. */
export type ChipArea = { rowWidth: number; gap: number; rows: number };

/**
 * The row of each chip, as a flex-wrap layout puts the chips in rows. A chip that leaves less
 * than 1 point of free space in the row goes to the next row. Thus a rounding error in the
 * layout cannot move a chip to a later row than this function gives.
 */
function rowOfEachChip<T>(ids: T[], widths: ReadonlyMap<T, number>, { rowWidth, gap }: ChipArea) {
  let row = 0;
  let x = 0;
  return ids.map((id) => {
    const width = widths.get(id)!;
    if (x > 0 && x + width > rowWidth - 1) {
      row++;
      x = 0;
    }
    x += width + gap;
    return row;
  });
}

/**
 * The chips in the given order, but with the selected chip in the last spot that shows if the
 * order puts it in a clipped row. A selected chip that shows keeps its place. Until every chip
 * and the row width are measured, the order does not change.
 */
export function keepSelectedVisible<T>(
  ids: T[],
  selectedId: T | undefined,
  widths: ReadonlyMap<T, number>,
  area: ChipArea | undefined,
): T[] {
  if (!area || selectedId === undefined || !ids.includes(selectedId)) return ids;
  if (!ids.every((id) => widths.has(id))) return ids;
  if (rowOfEachChip(ids, widths, area)[ids.indexOf(selectedId)] < area.rows) return ids;
  const rest = ids.filter((id) => id !== selectedId);
  const shown = rowOfEachChip(rest, widths, area).filter((row) => row < area.rows).length;
  for (let at = shown; at > 0; at--) {
    const order = [...rest.slice(0, at), selectedId, ...rest.slice(at)];
    if (rowOfEachChip(order.slice(0, at + 1), widths, area)[at] < area.rows) return order;
  }
  return [selectedId, ...rest];
}
