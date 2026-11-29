import type { Usage } from '../model/types.js';

export interface Budget {
  maxTokens?: number;  // 输入加输出的总 token
  maxMinutes?: number; // 累计运行时间，恢复后接着算
  maxCost?: number;    // 需要配置单价才生效
}

/** 不知道模型窗口时的保守默认值：宁可早压缩，也不要超窗口报错。用户配置 contextWindow 可以调大。 */
export const DEFAULT_CONTEXT_WINDOW = 64_000;

export interface Pricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

export function costOf(u: Usage, p?: Pricing): number | undefined {
  if (!p) return undefined;
  return (u.inputTokens * p.inputPerMillion + u.outputTokens * p.outputPerMillion) / 1_000_000;
}

/** 超了就返回原因，没超返回 undefined。每次调用模型之前检查：这是最早能拦住下一次花钱的地方。 */
export function checkBudget(
  b: Budget,
  s: { usage: Usage; elapsedMs: number; cost?: number },
): string | undefined {
  const total = s.usage.inputTokens + s.usage.outputTokens;
  if (b.maxTokens !== undefined && total >= b.maxTokens) {
    return `已用 ${total} tokens，达到上限 ${b.maxTokens}`;
  }
  if (b.maxMinutes !== undefined && s.elapsedMs >= b.maxMinutes * 60_000) {
    return `已运行 ${(s.elapsedMs / 60_000).toFixed(1)} 分钟，达到上限 ${b.maxMinutes} 分钟`;
  }
  if (b.maxCost !== undefined && s.cost !== undefined && s.cost >= b.maxCost) {
    return `费用 ${s.cost.toFixed(4)} 达到上限 ${b.maxCost}`;
  }
  return undefined;
}
