const MAX_CHARS = 300;

/**
 * Text from outside (a page address, an error) made safe for one log line: control characters,
 * line breaks and invisible or direction-changing characters become `?`, and long text is cut.
 * Put it inside the log call's single string, so a `%s` in it is not read as a placeholder.
 */
export function logSafe(value: unknown): string {
  const text = value instanceof Error ? value.message : String(value);
  return text.slice(0, MAX_CHARS).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?');
}
