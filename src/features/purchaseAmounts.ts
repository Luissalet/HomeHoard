export function currencyFractionDigits(currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function parsePurchaseMinor(value: string, currency: string): number | null {
  const match = /^(\d*)(?:[,.](\d+))?$/.exec(value.trim());
  if (!match) return null;
  const [, whole, fraction = ''] = match;
  const digits = currencyFractionDigits(currency);
  if (fraction.length > digits) return null;
  const minor = Number(whole + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function purchaseAmountInput(minor: number, currency: string, language: 'es' | 'en') {
  if (!Number.isSafeInteger(minor) || minor <= 0) return '';
  const digits = currencyFractionDigits(currency);
  return (minor / 10 ** digits).toLocaleString(language, { useGrouping: false, maximumFractionDigits: digits });
}
