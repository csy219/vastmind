import { capitalize } from './utils.ts';

export function title(s: string): string {
  return capitalize(s.trim());
}
