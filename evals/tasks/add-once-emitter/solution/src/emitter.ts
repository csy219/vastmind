type Fn = (...args: unknown[]) => void;
type Wrapped = Fn & { original?: Fn };

export class Emitter {
  private handlers = new Map<string, Wrapped[]>();

  on(event: string, fn: Fn): void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  once(event: string, fn: Fn): void {
    const wrapper: Wrapped = (...args) => {
      this.off(event, wrapper);
      fn(...args);
    };
    wrapper.original = fn;
    this.on(event, wrapper);
  }

  off(event: string, fn: Fn): void {
    const list = this.handlers.get(event);
    if (!list) return;
    this.handlers.set(event, list.filter((f) => f !== fn && f.original !== fn));
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }
}
