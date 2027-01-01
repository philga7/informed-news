/** Publisher domain from its URL, or null. */
export function publisherDomainFromUrl(publisherUrl: string | null): string | null {
  if (!publisherUrl) return null;
  try {
    return new URL(publisherUrl).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}
