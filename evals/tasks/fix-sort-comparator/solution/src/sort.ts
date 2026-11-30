export function sortNumbers(xs: number[]): number[] {
  return [...xs].sort((a, b) => a - b);
}
