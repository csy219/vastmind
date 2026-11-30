import { TIMEOUT_MS } from './config.ts';

export function greet(name: string, greeting = 'Hello'): string {
  return greeting + ', ' + name + '!';
}

export const timeout = TIMEOUT_MS;
