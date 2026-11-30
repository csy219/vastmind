import { fromCents, toCents } from './money.ts';

export interface Line {
  price: number;
  qty: number;
}

export function invoiceTotal(lines: Line[]): number {
  const cents = lines.reduce((sum, l) => sum + toCents(l.price) * l.qty, 0);
  return fromCents(cents);
}
