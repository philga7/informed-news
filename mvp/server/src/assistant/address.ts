import type { Request } from 'express';
import { publicApiHost } from '../publicHost.js';

const ownAddress = (req: Request): string => `${req.protocol}://${req.get('host') ?? 'localhost'}`;

/** The shell's address: the first CORS_ORIGINS entry, else this server, which then serves the shell itself. */
export function siteOf(req: Request): string {
  const shell = process.env.CORS_ORIGINS?.split(',')[0]?.trim().replace(/\/+$/, '');
  return shell ? shell : ownAddress(req);
}

/** This server's address as an assistant knows it: the public name when there is one, else the request's own. */
export function apiOf(req: Request): string {
  const host = publicApiHost();
  return host === null ? ownAddress(req) : `https://${host}`;
}

/** Where a client without a working credential learns how to sign in (RFC 9728). */
export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';
