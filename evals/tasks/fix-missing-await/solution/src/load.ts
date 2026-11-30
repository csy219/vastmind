export type Fetcher = (id: number) => Promise<string>;

export async function loadAll(ids: number[], fetchOne: Fetcher): Promise<string[]> {
  return Promise.all(ids.map((id) => fetchOne(id)));
}
