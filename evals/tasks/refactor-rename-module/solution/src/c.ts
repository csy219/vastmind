import { capitalize, truncate } from './strings.ts';

export function card(s: string): string {
  return capitalize(truncate(s, 8));
}
