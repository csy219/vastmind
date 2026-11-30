export function paginate<T>(items: T[], page: number, size: number): T[] {
  const start = (page - 1) * size;
  const out: T[] = [];
  for (let i = start; i <= start + size; i++) {
    if (i < items.length) out.push(items[i]!);
  }
  return out;
}
