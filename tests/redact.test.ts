import { describe, expect, it } from 'vitest';
import { createRedactor, redactDeep } from '../src/storage/redact.js';

describe('createRedactor', () => {
  const r = createRedactor(['my-very-secret-key-123']);

  it('已知的 Key 按原文整串替换', () => {
    expect(r('curl -H "x: my-very-secret-key-123"')).not.toContain('my-very-secret-key-123');
  });
  it('Bearer 令牌、sk- 密钥、GitHub 令牌', () => {
    expect(r('Authorization: Bearer abcdefghijklmnopqrstuvwx123456')).toContain('Bearer [已脱敏]');
    expect(r('key sk-acw-7f8b0000aaaa1111bbbb')).not.toContain('sk-acw');
    expect(r('ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('[已脱敏]');
  });
  it('password=xxx 这类键值对只脱敏值，保留键名', () => {
    expect(r('password=hunter2000')).toBe('password=[已脱敏]');
    expect(r('"api_key": "abcd1234efgh"')).toBe('"api_key": "[已脱敏]"');
  });
  it('私钥块整段脱敏', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----';
    expect(r(`k:\n${pem}\nend`)).toBe('k:\n[已脱敏]\nend');
  });
  it('普通文字和 max_tokens 不受影响', () => {
    expect(r('task-list max_tokens: 4096 修复登录失败')).toBe('task-list max_tokens: 4096 修复登录失败');
  });
  it('太短的已知值（不足 8 位）不当作密钥，避免把正常文字替换光', () => {
    expect(createRedactor(['abc'])('abc def')).toBe('abc def');
  });
});

describe('redactDeep', () => {
  it('只处理字符串叶子，结构不变，仍是合法 JSON', () => {
    const r = createRedactor(['my-very-secret-key-123']);
    const input = { a: ['my-very-secret-key-123', 1, null], b: { c: 'x "quoted" y', d: true } };
    const out = redactDeep(input, r);
    expect(JSON.parse(JSON.stringify(out))).toEqual({ a: ['[已脱敏]', 1, null], b: { c: 'x "quoted" y', d: true } });
  });
});
