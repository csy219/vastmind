import { parseConfig } from './config.ts';

export async function loadPort(text: string): Promise<number> {
  const cfg = await parseConfig(text);
  const port = Number(cfg.PORT);
  if (!Number.isInteger(port)) throw new Error('PORT 不是整数');
  return port;
}
