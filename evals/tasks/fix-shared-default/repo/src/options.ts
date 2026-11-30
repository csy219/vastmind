const DEFAULTS = { tags: [] as string[], limit: 10 };

export function makeOptions(overrides: { tags?: string[]; limit?: number } = {}) {
  const opts = DEFAULTS;
  if (overrides.tags) opts.tags.push(...overrides.tags);
  if (overrides.limit !== undefined) opts.limit = overrides.limit;
  return opts;
}
