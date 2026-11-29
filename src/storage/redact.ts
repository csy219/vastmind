export type Redactor = (s: string) => string;

const MASK = '[已脱敏]';

const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, MASK],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, `Bearer ${MASK}`],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, MASK],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  // 键名后可以带引号（JSON 写法 "api_key": "xxx"），值前也可以带引号
  [/\b(api[_-]?key|token|secret|password|passwd)\b(["']?)(\s*[:=]\s*)(["']?)[^\s"']{4,}/gi, `$1$2$3$4${MASK}`],
];

/** secrets：已知的敏感值（比如当前的 API Key），按原文整串替换，比任何正则都可靠。 */
export function createRedactor(secrets: Array<string | undefined> = []): Redactor {
  const literals = secrets
    .filter((s): s is string => typeof s === 'string' && s.length >= 8)
    .sort((a, b) => b.length - a.length);

  return (input) => {
    let out = input;
    for (const lit of literals) out = out.split(lit).join(MASK);
    for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
    return out;
  };
}

/** 只处理字符串叶子节点，保证落库的 JSON 结构不会被正则破坏。 */
export function redactDeep(value: unknown, redact: Redactor): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, redact)]));
  }
  return value;
}
