import { capitalize } from './strings.ts';

export function title(s: string): string {
  return capitalize(s.trim());
}
