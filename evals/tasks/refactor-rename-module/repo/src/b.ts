import { truncate } from './utils.ts';

export function preview(s: string): string {
  return truncate(s, 10);
}
