/** What the embed worker reads (NEWS-481): story entries, Breaking items and CFP items. */
export type ItemKind = 'entry' | 'breaking' | 'cfp_item';

export type EmbedItem = {
  kind: ItemKind;
  id: string;
  /** An entry's or Breaking item's headline, or a CFP title. */
  title: string | null;
  /** An entry's body and change list; blank for the other kinds. */
  text: string;
};

export const EMBED_MAX_CHARS = 6_000;

/**
 * The text sent to the model: EmbeddingGemma 2's document prompt, filled the way the
 * NEWS-479 test filled it. Changing this changes the vectors, so change EMBED_MODEL
 * (vectorStore.ts) with it.
 */
export function embedText(item: EmbedItem): string {
  const title = item.title?.trim() || 'none';
  // Counted in whole characters: cutting a surrogate pair in half makes text the model server can't read.
  const text = [...item.text.trim()].slice(0, EMBED_MAX_CHARS).join('');
  return `title: ${title} | text: ${text || title}`;
}
