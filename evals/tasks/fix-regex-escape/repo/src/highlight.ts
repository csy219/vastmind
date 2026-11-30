export function highlight(text: string, term: string): string {
  if (!term) return text;
  return text.replace(new RegExp(term, 'gi'), (m) => '[' + m + ']');
}
