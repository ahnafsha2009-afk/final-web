import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const htmlPath = path.join(rootDir, 'dist', 'index.html');
const vercelPath = path.join(rootDir, 'vercel.json');

if (!fs.existsSync(htmlPath)) {
  console.error('Missing dist/index.html — run vite build first.');
  process.exit(1);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const scriptRegex = /<script(?![^>]*\bsrc\s*=)([^>]*)>([\s\S]*?)<\/script>/gi;
const hashes = new Set();

let match;
while ((match = scriptRegex.exec(html)) !== null) {
  const attrs = match[1] || '';
  const content = match[2] || '';
  if (!content.trim() && !/\btype\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
  if (/\btype\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
  const digest = crypto.createHash('sha256').update(content, 'utf8').digest('base64');
  hashes.add(`'sha256-${digest}'`);
}

if (hashes.size === 0) {
  console.log('No inline executable <script> tags found in dist/index.html.');
}

const scriptSrcParts = [
  "'self'",
  ...hashes,
  'https://apis.google.com',
  'https://accounts.google.com',
];

const cspValue = [
  "default-src 'self'",
  `script-src ${scriptSrcParts.join(' ')}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://script.google.com https://script.googleusercontent.com https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://*.firebaseapp.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

const vercelCfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
let updatedCount = 0;

if (Array.isArray(vercelCfg.headers)) {
  for (const rule of vercelCfg.headers) {
    if (!Array.isArray(rule.headers)) continue;
    for (const hdr of rule.headers) {
      if (String(hdr.key || '').toLowerCase() === 'content-security-policy') {
        hdr.value = cspValue;
        updatedCount++;
      }
    }
  }
}

fs.writeFileSync(vercelPath, JSON.stringify(vercelCfg, null, 2) + '\n', 'utf8');
console.log(`Updated ${updatedCount} CSP header(s) in vercel.json with ${hashes.size} SHA-256 script hash(es) (no 'unsafe-inline' in script-src).`);
