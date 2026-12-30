import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

type VercelRequest = IncomingMessage & {
  url?: string;
  body?: unknown;
  readableEnded?: boolean;
  _body?: boolean;
};

let appPromise: ReturnType<typeof createApp> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = createApp({ enableVite: false, enableScheduler: false }).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

/**
 * Reconstructs the original /api/* request path whether Vercel preserved req.url
 * or rewrote it to /api/index?__path=<subpath>.
 */
function normalizeRequestUrl(req: VercelRequest): void {
  const rawUrl = req.url || '/';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, 'http://localhost');
  } catch {
    return;
  }

  const isIndexPath = parsed.pathname === '/api/index' || parsed.pathname === '/api/index.js';
  const rewritePath = parsed.searchParams.get('__path');

  if (rewritePath !== null) {
    parsed.searchParams.delete('__path');
  }

  const qs = parsed.searchParams.toString();
  const suffix = qs ? `?${qs}` : '';

  if (isIndexPath) {
    if (rewritePath !== null) {
      const cleaned = rewritePath
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/^\/+/, '');
      if (cleaned && !cleaned.split('/').some((seg) => seg === '..')) {
        req.url = `/api/${cleaned}${suffix}`;
        return;
      }
      req.url = `/api${suffix}`;
      return;
    }

    const origHeader = String(
      req.headers['x-vercel-original-url'] ||
        req.headers['x-forwarded-uri'] ||
        req.headers['x-invoke-path'] ||
        '',
    ).trim();
    if (
      origHeader.startsWith('/api/') &&
      !origHeader.startsWith('/api/index') &&
      !/[\x00-\x1f\x7f]/.test(origHeader)
    ) {
      req.url = origHeader;
      return;
    }

    req.url = `/api${suffix}`;
    return;
  }

  // Original /api/* path was preserved; strip only internal __path if Vercel appended it
  if (rewritePath !== null) {
    req.url = `${parsed.pathname}${suffix}`;
  }
}

export default async function handler(req: VercelRequest, res: ServerResponse): Promise<void> {
  try {
    normalizeRequestUrl(req);

    // Prevent Express body-parser from stalling if the runtime already consumed req.body
    if (req.readableEnded && req.body !== undefined) {
      req._body = true;
    }

    const app = await getApp();

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        res.removeListener('finish', done);
        res.removeListener('close', done);
        resolve();
      };

      res.once('finish', done);
      res.once('close', done);

      if (res.writableEnded || res.destroyed) {
        done();
        return;
      }

      app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
    });
  } catch (err) {
    console.error('Serverless API initialization error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          error: 'API initialization failed.',
          code: 'SERVERLESS_INIT_ERROR',
        }),
      );
    }
  }
}
