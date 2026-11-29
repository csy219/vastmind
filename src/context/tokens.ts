import type { ContentBlock, Message } from '../model/types.js';

// 平假名、片假名、汉字（含扩展 A 和兼容区）、韩文音节
const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/g;

/** 粗略估算：中日韩文字约 1 字 1 token，其余约 3.5 个字符 1 token。偏保守（宁可高估）。 */
export function estimateText(s: string): number {
  if (!s) return 0;
  const cjk = (s.match(CJK) ?? []).length;
  return Math.ceil(cjk + (s.length - cjk) / 3.5);
}

function blockText(b: ContentBlock): string {
  if (b.type === 'text') return b.text;
  if (b.type === 'tool_use') return b.name + JSON.stringify(b.input ?? {});
  return b.content;
}

export function estimateMessage(m: Message): number {
  return 4 + m.content.reduce((n, b) => n + estimateText(blockText(b)) + 3, 0);
}

export function estimateMessages(ms: Message[]): number {
  return ms.reduce((n, m) => n + estimateMessage(m), 0);
}

/** 用接口返回的真实 token 数校正估算：系数限制在 0.5 到 2 之间，避免一次异常值带偏后面所有的判断。 */
export function calibrationFactor(estimated: number, actual: number): number {
  if (estimated <= 0 || actual <= 0) return 1;
  return Math.min(2, Math.max(0.5, actual / estimated));
}
