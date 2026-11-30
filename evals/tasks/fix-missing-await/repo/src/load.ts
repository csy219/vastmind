export type Fetcher = (id: number) => Promise<string>;

export async function loadAll(ids: number[], fetchOne: Fetcher): Promise<string[]> {
  const results = ids.map(async (id) => fetchOne(id));
  return results as unknown as string[];
}
