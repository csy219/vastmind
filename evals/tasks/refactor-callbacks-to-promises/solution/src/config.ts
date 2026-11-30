export async function parseConfig(text: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 0) throw new Error('无效行：' + t);
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}
