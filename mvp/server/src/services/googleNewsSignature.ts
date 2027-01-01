import * as cheerio from 'cheerio';

export type GoogleNewsSignature = { sig: string; ts: number };

/** The signature a Google News article page carries, needed to ask for the publisher URL. */
export function extractGoogleNewsSignature(html: string): GoogleNewsSignature | null {
  const $ = cheerio.load(html);
  const el = $('[data-n-a-sg][data-n-a-ts]').first();
  const sig = el.attr('data-n-a-sg');
  const ts = el.attr('data-n-a-ts');
  return sig && ts && /^\d+$/.test(ts) ? { sig, ts: Number(ts) } : null;
}
