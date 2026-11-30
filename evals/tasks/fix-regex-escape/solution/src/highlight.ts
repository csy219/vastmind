function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$\{}()|[\]\\]/g, '\\$&');
}

export function highlight(text: string, term: string): string {
  if (!term) return text;
  return text.replace(new RegExp(escapeRegExp(term), 'gi'), (m) => '[' + m + ']');
}
