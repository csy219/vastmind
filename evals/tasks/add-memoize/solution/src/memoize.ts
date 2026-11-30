export function memoize<A, R>(fn: (arg: A) => R): ((arg: A) => R) & { clear(): void } {
  const cache = new Map<A, R>();
  const wrapped = ((arg: A): R => {
    if (cache.has(arg)) return cache.get(arg) as R;
    const value = fn(arg);
    cache.set(arg, value);
    return value;
  }) as ((arg: A) => R) & { clear(): void };
  wrapped.clear = () => cache.clear();
  return wrapped;
}
