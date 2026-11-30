const RATES: Record<string, { base: number; perKg: number }> = {
  CN: { base: 8, perKg: 2 },
  JP: { base: 20, perKg: 5 },
  US: { base: 35, perKg: 8 },
  DE: { base: 40, perKg: 8 },
};

export function shippingCost(country: string, weightKg: number): number {
  if (!Object.hasOwn(RATES, country)) throw new Error('不支持的国家：' + country);
  const r = RATES[country]!;
  return r.base + weightKg * r.perKg;
}
