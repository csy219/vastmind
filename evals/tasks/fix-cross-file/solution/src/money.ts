/** 元转分 */
export function toCents(yuan: number): number {
  return Math.round(yuan * 100);
}

/** 分转元 */
export function fromCents(cents: number): number {
  return cents / 100;
}
