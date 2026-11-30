const DEFAULTS = { tags: [] as string[], limit: 10 };

export function makeOptions(overrides: { tags?: string[]; limit?: number } = {}) {
  return {
    tags: [...DEFAULTS.tags, ...(overrides.tags ?? [])],
    limit: overrides.limit ?? DEFAULTS.limit,
  };
}
