type Row = Record<string, string | number>;

function cell(v: string | number | undefined): string {
  const s = v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCsv(rows: Row[]): string {
  if (rows.length === 0) return '';
  const header = Object.keys(rows[0]!);
  const lines = [header.map(cell).join(',')];
  for (const r of rows) lines.push(header.map((k) => cell(r[k])).join(','));
  return lines.join('\n');
}
