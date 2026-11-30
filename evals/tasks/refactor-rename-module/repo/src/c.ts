import { capitalize, truncate } from './utils.ts';

export function card(s: string): string {
  return capitalize(truncate(s, 8));
}
