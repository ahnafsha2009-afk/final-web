import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

const MIN_GATE_SECRET_LENGTH = 16;

export const requireGateSecret = (req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('Cache-Control', 'no-store');
  res.vary('Authorization');
  res.removeHeader('Access-Control-Allow-Origin');

  const expected = (process.env['GATE_API_SECRET'] || '').trim();
  if (!expected || expected.length < MIN_GATE_SECRET_LENGTH) {
    res.status(503).json({
      error: 'Service Unavailable: Gate API authentication is not properly configured.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing Bearer token.' });
    return;
  }

  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided) {
    res.status(401).json({ error: 'Unauthorized: Empty Bearer token.' });
    return;
  }

  const expectedBuf = sha256Digest(expected);
  const providedBuf = sha256Digest(provided);

  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    res.status(401).json({ error: 'Unauthorized: Invalid gate API secret.' });
    return;
  }

  next();
};
