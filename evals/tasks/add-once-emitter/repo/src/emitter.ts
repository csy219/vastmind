type Fn = (...args: unknown[]) => void;

export class Emitter {
  private handlers = new Map<string, Fn[]>();

  on(event: string, fn: Fn): void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  off(event: string, fn: Fn): void {
    const list = this.handlers.get(event);
    if (!list) return;
    this.handlers.set(event, list.filter((f) => f !== fn));
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }
}
