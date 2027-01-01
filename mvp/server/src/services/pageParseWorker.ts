import { parentPort, workerData } from 'node:worker_threads';
import { prepareHtmlForParse } from './htmlParseGuard.js';
import { extractPublisherBodyFromHtml, type PublisherBodyResult } from './publisherBodyExtract.js';

/**
 * Runs in a worker thread, started by pageParse.ts: takes one page, posts one result, ends.
 * Everything that reads the page's text belongs here. Keep the imports small: each page loads them.
 */
export type PageParseJob = { kind: 'body'; html: string; pageUrl: string };

export type PageParseResults = { body: PublisherBodyResult };

async function parse(job: PageParseJob): Promise<PublisherBodyResult> {
  return extractPublisherBodyFromHtml(await prepareHtmlForParse(job.html), job.pageUrl);
}

parentPort?.postMessage(await parse(workerData as PageParseJob));
