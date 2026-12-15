import type { IncomingMessage } from 'node:http';

/**
 * The API's public name (NEWS-422), from PUBLIC_API_HOST: a host name only, such
 * as `news-api.informedcrew.com`, with no scheme, port or path. It is read on each
 * request so tests can change it. Unset or empty means there is no public name:
 * nothing is refused and no HSTS is sent.
 */

const HOST_NAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '');
}

/** The configured public host, lowercased; null when unset. Throws when malformed. */
export function publicApiHost(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.PUBLIC_API_HOST;
  if (raw === undefined || raw.trim() === '') return null;
  const host = normalizeHost(raw);
  if (!HOST_NAME.test(host)) {
    throw new Error(
      'PUBLIC_API_HOST must be a host name only, such as news-api.example.com (no scheme, port or path)',
    );
  }
  return host;
}

/** The host part of a Host or X-Forwarded-Host value: the first entry, no port. */
function hostOf(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const first = value.split(',')[0]?.trim() ?? '';
  if (first === '') return null;
  // An IPv6 literal keeps its brackets; anything else drops a trailing :port.
  const host = first.startsWith('[') ? first.slice(0, first.indexOf(']') + 1) : first.replace(/:\d*$/, '');
  return normalizeHost(host);
}

/**
 * True when the request arrived on the public name. Both the Host header and
 * X-Forwarded-Host are checked, so either one naming the public host counts:
 * that can only refuse more, never less. Any other host (localhost, the
 * Tailscale name, an unknown one) is not public.
 */
export function isPublicHostRequest(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): boolean {
  const publicHost = publicApiHost(env);
  if (!publicHost) return false;
  return hostOf(req.headers.host) === publicHost || hostOf(req.headers['x-forwarded-host']) === publicHost;
}
