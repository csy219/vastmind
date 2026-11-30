export function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export function isPhoneCN(s: string): boolean {
  const t = s.replace(/[\s-]/g, '').replace(/^(\+86|86)/, '');
  return /^1[3-9]\d{9}$/.test(t);
}
