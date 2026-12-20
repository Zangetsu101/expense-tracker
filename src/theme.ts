// Categories' selected shared-root treatment. Keep the palette together for reuse.
export const theme = {
  colors: {
    background: '#101820',
    surface: '#1d2a34',
    root: '#15212a',
    raised: '#263641',
    line: '#35434d',
    text: '#f1f5f4',
    muted: '#b1c0c7',
    accent: '#8be0be',
    selected: '#52766c',
    onSelected: '#f2f4f0',
    warning: '#f4c998',
    /** Liquid Accounts, and the money put into Investments. */
    liquid: '#8cc8ef',
    /** The band behind a Transfer in a list of Transactions, and the bar at its left edge. */
    transferBg: '#172330',
    transferBar: '#8da8dc',
    /** The dashed outline of the icon of a row that reports leave out. */
    excludedBorder: '#4a5c68',
    /** The tint behind the text that matches a search. */
    matchTint: 'rgba(139,224,190,0.28)',
    /** The tint behind a control that has a choice in use. */
    selectedTint: 'rgba(82,118,108,0.35)',
    /** The tint behind a warning that stays in the page. */
    warningTint: 'rgba(244,201,152,0.12)',
    /** The shade behind a sheet. */
    scrim: '#0009',
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, indent: 24 },
  radius: { group: 10, control: 12, elbow: 6 },
  type: { body: 16, detail: 14, caption: 12, heading: 18 },
  controlHeight: 48,
} as const;

export function pressableOpacity(
  state: { disabled?: boolean | null; pressed: boolean },
  opacity: { disabled: number; pressed: number },
): number {
  if (state.disabled) return opacity.disabled;
  return state.pressed ? opacity.pressed : 1;
}
