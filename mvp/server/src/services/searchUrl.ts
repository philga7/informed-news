/** Lowercase, accent-free, punctuation collapsed to single spaces — for same-story title matching. */
export function normalizeTitleForMatch(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
