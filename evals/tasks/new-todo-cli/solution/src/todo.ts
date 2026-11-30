export interface Todo { id: number; title: string; done: boolean }

export class TodoList {
  private items: Todo[] = [];
  private nextId = 1;

  add(title: string): number {
    const t = title.trim();
    if (!t) throw new Error('标题不能为空');
    const id = this.nextId++;
    this.items.push({ id, title: t, done: false });
    return id;
  }

  complete(id: number): void {
    const item = this.items.find((x) => x.id === id);
    if (!item) throw new Error('找不到条目：' + id);
    item.done = true;
  }

  list(filter: 'all' | 'open' | 'done' = 'all'): Todo[] {
    return this.items
      .filter((x) => filter === 'all' || (filter === 'done' ? x.done : !x.done))
      .map((x) => ({ ...x }));
  }
}
