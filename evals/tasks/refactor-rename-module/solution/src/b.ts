import { truncate } from './strings.ts';

export function preview(s: string): string {
  return truncate(s, 10);
}
