export interface Diff { path: string; type: 'added' | 'removed' | 'changed' }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function walk(a: unknown, b: unknown, path: string, out: Diff[]): void {
  if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const p = path === '' ? k : path + '.' + k;
      if (!(k in a)) out.push({ path: p, type: 'added' });
      else if (!(k in b)) out.push({ path: p, type: 'removed' });
      else walk(a[k], b[k], p, out);
    }
    return;
  }
  if (a !== b) out.push({ path, type: 'changed' });
}

export function diff(a: unknown, b: unknown): Diff[] {
  const out: Diff[] = [];
  walk(a, b, '', out);
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}
