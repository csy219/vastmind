import { parseConfig } from './config.ts';

export function loadPort(text: string, cb: (err: Error | null, port?: number) => void): void {
  parseConfig(text, (err, cfg) => {
    if (err) return cb(err);
    const port = Number(cfg!.PORT);
    if (!Number.isInteger(port)) return cb(new Error('PORT 不是整数'));
    cb(null, port);
  });
}
