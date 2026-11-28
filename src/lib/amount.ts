/** The amount as the amount keypad shows it, such as `4500.00`. */
export function formatAmountMinor(minor: number): string {
  return (minor / 100).toFixed(2);
}

/** The keypad text in minor units, rounded. Text that is not a number gives `NaN`. */
export function roundAmountMinor(text: string): number {
  return Math.round(Number(text) * 100);
}

export function parsePositiveAmountMinor(value: string): number {
  const match = /^(?:0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Enter a positive amount with at most two decimal places.');
  const [whole] = value.trim().split('.');
  const minor = Number(whole) * 100 + Number((match[1] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(minor) || minor <= 0)
    throw new Error('Enter a positive amount within the supported range.');
  return minor;
}
