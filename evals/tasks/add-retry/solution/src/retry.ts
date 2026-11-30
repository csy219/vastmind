import { sleep } from './sleep.ts';

export async function retry<T>(fn: () => Promise<T>, opts: { retries: number; delayMs: number }): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (attempt < opts.retries) await sleep(opts.delayMs);
    }
  }
  throw last;
}
