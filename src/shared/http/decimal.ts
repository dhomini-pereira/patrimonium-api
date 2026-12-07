export function decimalString(value: string | number): string {
  return typeof value === 'string' ? value : value.toFixed(2);
}

export function moneyToCents(value: string): number {
  const [whole, fraction = '00'] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
