export function shippingCost(country: string, weightKg: number): number {
  if (country === 'CN') {
    return 8 + weightKg * 2;
  }
  if (country === 'JP') {
    return 20 + weightKg * 5;
  }
  if (country === 'US') {
    return 35 + weightKg * 8;
  }
  if (country === 'DE') {
    return 40 + weightKg * 8;
  }
  throw new Error('不支持的国家：' + country);
}
