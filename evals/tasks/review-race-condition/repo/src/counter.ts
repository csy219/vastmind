let value = 0;

export async function increment(delayMs: number): Promise<number> {
  const current = value;
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  value = current + 1;
  return value;
}

export function get(): number {
  return value;
}
