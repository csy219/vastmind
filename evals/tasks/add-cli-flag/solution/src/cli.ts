const ITEMS = [
  { name: 'apple', qty: 3 },
  { name: 'pear', qty: 0 },
];

export function run(argv: string[]): string {
  let json = false;
  for (const a of argv) {
    if (a === '--json') json = true;
    else if (a.startsWith('--')) throw new Error('未知选项：' + a);
  }
  if (json) return JSON.stringify(ITEMS, null, 2);
  return ITEMS.map((i) => i.name + ': ' + i.qty).join('\n');
}
