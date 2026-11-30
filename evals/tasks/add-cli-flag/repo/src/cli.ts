const ITEMS = [
  { name: 'apple', qty: 3 },
  { name: 'pear', qty: 0 },
];

export function run(argv: string[]): string {
  void argv;
  return ITEMS.map((i) => i.name + ': ' + i.qty).join('\n');
}
