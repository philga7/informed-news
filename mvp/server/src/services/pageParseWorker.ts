import { parentPort, workerData } from 'node:worker_threads';
import { extractGoogleNewsSignature, type GoogleNewsSignature } from './googleNewsSignature.js';
import { prepareHtmlForParse } from './htmlParseGuard.js';
import { extractPublisherBodyFromHtml, type PublisherBodyResult } from './publisherBodyExtract.js';
import { extractPublisherUrl } from './publisherLinkExtract.js';

/**
 * Runs in a worker thread, started by pageParse.ts: takes one page, posts one result, ends.
 * Everything that reads the page's text belongs here. Keep the imports small: each page loads them.
 */
export type PageParseJob =
  | { kind: 'body'; html: string; pageUrl: string }
  | { kind: 'link'; html: string; pageUrl: string; sourceDomain: string }
  | { kind: 'googleSignature'; html: string };

export type PageParseResults = {
  body: PublisherBodyResult;
  link: string | null;
  googleSignature: GoogleNewsSignature | null;
};

async function parse(job: PageParseJob): Promise<PageParseResults[PageParseJob['kind']]> {
  const html = await prepareHtmlForParse(job.html);
  switch (job.kind) {
    case 'body':
      return extractPublisherBodyFromHtml(html, job.pageUrl);
    case 'link':
      return extractPublisherUrl(html, job.pageUrl, job.sourceDomain);
    case 'googleSignature':
      return extractGoogleNewsSignature(html);
  }
}

parentPort?.postMessage(await parse(workerData as PageParseJob));
