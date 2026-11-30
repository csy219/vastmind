import { TIMEOUT_MS } from './config.ts';

export function greet(name: string): string {
  return 'Hello, ' + name + '!';
}

export const timeout = TIMEOUT_MS;
