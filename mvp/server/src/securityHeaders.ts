import type { RequestHandler } from 'express';
import { isPublicHostRequest } from './publicHost.js';

/** One year; no includeSubDomains and no preload on an API-only name (NEWS-422). */
export const HSTS_VALUE = 'max-age=31536000';

/**
 * Security headers (NEWS-422). On every host: no MIME sniffing, no framing, and a
 * referrer that drops the path across origins. HSTS only on the public name: the
 * Tailscale name and localhost are left alone.
 */
export function securityHeaders(): RequestHandler {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isPublicHostRequest(req)) res.setHeader('Strict-Transport-Security', HSTS_VALUE);
    next();
  };
}
