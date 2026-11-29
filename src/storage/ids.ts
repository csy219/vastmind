import { randomBytes } from 'node:crypto';

let lastMs = 0;
let counter = 0;

// 按时间可排序：9 位 36 进制毫秒时间戳 + 3 位同一毫秒内的计数 + 8 位随机十六进制。
// 计数保证同一进程里连续创建的 ID 严格递增（只靠随机数的话，同一毫秒内的先后是乱的）。
export function newId(): string {
  const now = Math.max(Date.now(), lastMs); // 系统时钟倒退时也不让 ID 变小
  if (now === lastMs) counter++;
  else {
    lastMs = now;
    counter = 0;
  }
  return now.toString(36).padStart(9, '0') + counter.toString(36).padStart(3, '0') + randomBytes(4).toString('hex');
}

export const nowIso = (): string => new Date().toISOString();
