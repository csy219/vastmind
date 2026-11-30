/** 元转分 */
export function toCents(yuan: number): number {
  return Math.floor(yuan * 100);
}

/** 分转元 */
export function fromCents(cents: number): number {
  return cents / 100;
}
