import { randomBytes } from 'node:crypto';

// 按时间可排序：毫秒时间戳的 36 进制补零到 9 位，再接 10 位随机十六进制
export const newId = (): string => Date.now().toString(36).padStart(9, '0') + randomBytes(5).toString('hex');

export const nowIso = (): string => new Date().toISOString();
