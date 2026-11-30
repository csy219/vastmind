export function fizzbuzz(n: number): string[] {
  if (!Number.isInteger(n)) throw new RangeError('n 必须是整数');
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    out.push(i % 15 === 0 ? 'FizzBuzz' : i % 3 === 0 ? 'Fizz' : i % 5 === 0 ? 'Buzz' : String(i));
  }
  return out;
}
