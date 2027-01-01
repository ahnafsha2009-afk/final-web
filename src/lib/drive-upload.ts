import crypto from 'node:crypto';

const MIME_EXT_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/tiff': 'tiff',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/x-canon-cr2': 'cr2',
  'image/x-nikon-nef': 'nef',
  'image/x-adobe-dng': 'dng',
  'image/x-sony-arw': 'arw',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

export const GAS_SINGLE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB raw (~5.3 MB base64)
export const GAS_CHUNK_RAW_BYTES = 3 * 1024 * 1024; // 3 MB raw (~4 MB base64 per chunk)
export const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{8,160}$/;

export interface GasUploadServerConfig {
  enabled: boolean;
  uploadUrl: string;
  secret: string;
  chunkRawBytes: number;
  singleMaxBytes: number;
}

export function getGasUploadConfig(): GasUploadServerConfig {
  const rawUrl = (process.env['GAS_UPLOAD_URL'] || '').trim();
  const secret = (process.env['GAS_UPLOAD_SECRET'] || '').trim();

  if (!rawUrl || !secret) {
    return {
      enabled: false,
      uploadUrl: '',
      secret: '',
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES,
    };
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return {
        enabled: false,
        uploadUrl: '',
        secret: '',
        chunkRawBytes: GAS_CHUNK_RAW_BYTES,
        singleMaxBytes: GAS_SINGLE_MAX_BYTES,
      };
    }
    return {
      enabled: true,
      uploadUrl: parsed.toString(),
      secret,
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES,
    };
  } catch {
    return {
      enabled: false,
      uploadUrl: '',
      secret: '',
      chunkRawBytes: GAS_CHUNK_RAW_BYTES,
      singleMaxBytes: GAS_SINGLE_MAX_BYTES,
    };
  }
}

export function sanitizeFilePart(raw: string, fallback: string, maxLen = 56): string {
  const cleaned = String(raw || '')
    .normalize('NFKC')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen).trim() || fallback;
}

export function extractSafeExtension(originalFileName: string, mimeType = ''): string {
  const cleanName = String(originalFileName || '').trim();
  const lastDot = cleanName.lastIndexOf('.');
  if (lastDot > 0 && lastDot < cleanName.length - 1) {
    const ext = cleanName
      .slice(lastDot + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 10);
    if (ext) return ext;
  }
  const cleanMime = String(mimeType || '').split(';')[0]!.trim().toLowerCase();
  if (cleanMime && MIME_EXT_MAP[cleanMime]) {
    return MIME_EXT_MAP[cleanMime]!;
  }
  return 'jpg';
}

export function buildStandardizedFileName(params: {
  name: string;
  institution: string;
  label: string;
  originalFileName?: string;
  mimeType?: string;
}): string {
  const safeName = sanitizeFilePart(params.name, 'Participant', 48);
  const safeInst = sanitizeFilePart(params.institution, 'Institution', 56);
  const safeLabel = sanitizeFilePart(params.label, 'Entry', 40);
  const ext = extractSafeExtension(params.originalFileName || '', params.mimeType || '');
  const base = `${safeName} - ${safeInst} - ${safeLabel}`.slice(0, 150).trim();
  return `${base}.${ext}`;
}

export function sanitizeStoredFileName(raw: string, fallback = 'submission'): string {
  const cleaned = String(raw || '')
    .normalize('NFKC')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 180);
}

export function sanitizeDriveFileId(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return DRIVE_FILE_ID_REGEX.test(trimmed) ? trimmed : '';
}

const BLOCKED_URL_HOSTS = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[::1\]|::1$|metadata\.google\.internal$)/i;

export function validateSafeHttpsUrl(raw: unknown, fieldName = 'URL'): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error(`Please provide a valid https:// ${fieldName}.`);
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error(`Invalid characters in ${fieldName}.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Please enter a valid https:// ${fieldName}.`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    !parsed.hostname ||
    BLOCKED_URL_HOSTS.test(parsed.hostname.toLowerCase()) ||
    parsed.hostname.toLowerCase().endsWith('.local') ||
    parsed.hostname.toLowerCase().endsWith('.internal')
  ) {
    throw new Error(`Only secure public https:// links are allowed for ${fieldName}.`);
  }
  return parsed.toString().slice(0, 1000);
}

export function validateOptionalHttpsUrl(raw: unknown, fieldName = 'URL'): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return validateSafeHttpsUrl(trimmed, fieldName);
}

export function validateInstagramUrlOrHandle(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('Invalid characters in Instagram Profile URL.');
  }
  if (/^https:\/\//i.test(trimmed)) {
    return validateSafeHttpsUrl(trimmed, 'Instagram Profile URL');
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error('Instagram Profile URL must use https:// or be an @username handle.');
  }
  const handleCandidate = trimmed.replace(/^@+/, '').replace(/\/+$/, '');
  if (/^[A-Za-z0-9._]{1,30}$/.test(handleCandidate)) {
    return `https://www.instagram.com/${handleCandidate}`;
  }
  throw new Error('Please enter a valid https:// Instagram Profile URL or @username handle.');
}

export function extractDriveIdFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!/(^|\.)drive\.google\.com$/i.test(u.hostname) && !/(^|\.)docs\.google\.com$/i.test(u.hostname)) {
      return '';
    }
    const fileMatch = u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{8,160})/);
    if (fileMatch?.[1]) return fileMatch[1];
    const docMatch = u.pathname.match(/\/d\/([A-Za-z0-9_-]{8,160})/);
    if (docMatch?.[1]) return docMatch[1];
    const idParam = u.searchParams.get('id') || '';
    return DRIVE_FILE_ID_REGEX.test(idParam) ? idParam : '';
  } catch {
    return '';
  }
}

export function normalizeDriveUploadResult(input: {
  fileId?: unknown;
  fileUrl?: unknown;
  directViewUrl?: unknown;
  driveUrl?: unknown;
}): { fileId: string; fileUrl: string; directViewUrl: string } {
  const rawFileUrl = String(input.fileUrl || input.driveUrl || '').trim();
  const rawDirectUrl = String(input.directViewUrl || '').trim();
  let fileId = sanitizeDriveFileId(input.fileId);

  if (!fileId && rawFileUrl) {
    fileId = extractDriveIdFromUrl(rawFileUrl);
  }
  if (!fileId && rawDirectUrl) {
    fileId = extractDriveIdFromUrl(rawDirectUrl);
  }

  let fileUrl = '';
  if (rawFileUrl) {
    fileUrl = validateSafeHttpsUrl(rawFileUrl, 'Google Drive link');
  } else if (fileId) {
    fileUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
  } else {
    throw new Error('Missing fileUrl from upload response.');
  }

  let directViewUrl = '';
  if (rawDirectUrl) {
    directViewUrl = validateSafeHttpsUrl(rawDirectUrl, 'direct view URL');
  } else if (fileId) {
    directViewUrl = `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
  } else {
    directViewUrl = fileUrl;
  }

  return { fileId, fileUrl, directViewUrl };
}

export function sanitizeMimeType(raw: unknown, fallback = 'application/octet-stream'): string {
  const clean = String(raw || '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
  if (!clean || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(clean)) {
    return fallback;
  }
  return clean.slice(0, 120);
}

const DISALLOWED_UPLOAD_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-executable',
  'application/x-sh',
  'application/x-csh',
  'application/x-httpd-php',
  'application/x-php',
  'text/x-shellscript',
  'text/xml',
  'application/xml',
]);

const DISALLOWED_EXTENSIONS = new Set([
  'svg', 'svgz', 'html', 'htm', 'xhtml', 'xml', 'xsl',
  'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx',
  'php', 'phtml', 'php5', 'phar',
  'sh', 'bash', 'zsh', 'csh', 'ksh',
  'exe', 'dll', 'so', 'dylib', 'bin', 'msi', 'com',
  'bat', 'cmd', 'ps1', 'vbs', 'wsf', 'scr', 'jar',
  'jsp', 'jspx', 'asp', 'aspx', 'py', 'rb', 'pl', 'cgi', 'hta',
]);

export const MAX_SERVER_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export type VerifiedImageMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'image/gif'
  | 'image/bmp'
  | 'image/tiff'
  | 'image/heic'
  | 'image/heif'
  | 'image/avif';

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

export function detectSafeImageMimeFromMagicBytes(buf: Buffer): VerifiedImageMime | null {
  if (!buf || buf.length < 4) return null;
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6) {
    const sig6 = buf.subarray(0, 6).toString('ascii');
    if (sig6 === 'GIF87a' || sig6 === 'GIF89a') return 'image/gif';
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return 'image/bmp';
  }
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return 'image/tiff';
  }
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (AVIF_BRANDS.has(brand)) return 'image/avif';
    if (HEIF_BRANDS.has(brand)) return brand === 'mif1' || brand === 'msf1' ? 'image/heif' : 'image/heic';
  }
  return null;
}

export function generateUuidStorageName(mimeType: string, fallbackExt = 'bin'): string {
  const cleanMime = sanitizeMimeType(mimeType, 'application/octet-stream');
  const ext = (MIME_EXT_MAP[cleanMime] || fallbackExt).replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `${crypto.randomUUID()}.${ext}`;
}

export function assertSafeFileExtension(originalFileName?: string): void {
  if (!originalFileName) return;
  const cleanName = String(originalFileName).trim();
  const base = cleanName.split(/[\\/]/).pop() || cleanName;
  const parts = base.split('.');
  if (parts.length < 2) return;
  // Inspect final extension and any double-extension script suffixes like "photo.php.jpg"
  const lastExt = parts[parts.length - 1]!.toLowerCase().trim();
  if (DISALLOWED_EXTENSIONS.has(lastExt)) {
    throw new Error('Unsupported or unsafe file extension.');
  }
  for (let i = 1; i < parts.length - 1; i++) {
    const inner = parts[i]!.toLowerCase().trim();
    if (DISALLOWED_EXTENSIONS.has(inner)) {
      throw new Error('Unsafe double file extension detected.');
    }
  }
}

export function assertSafeUploadMimeType(
  uploadType: 'ca' | 'lensation',
  mimeType: string,
  originalFileName?: string,
): string {
  assertSafeFileExtension(originalFileName);
  const clean = sanitizeMimeType(mimeType, 'application/octet-stream');
  if (DISALLOWED_UPLOAD_MIMES.has(clean) || clean.startsWith('text/')) {
    throw new Error('Unsupported or unsafe file type.');
  }
  if (uploadType === 'ca') {
    if (!clean.startsWith('image/')) {
      throw new Error('CA profile photo must be an image file (JPG, PNG, WEBP, HEIC).');
    }
    return clean;
  }
  const allowedLensation =
    clean.startsWith('image/') ||
    clean === 'application/pdf' ||
    clean === 'application/zip' ||
    clean === 'application/x-zip-compressed' ||
    clean === 'video/mp4' ||
    clean === 'video/quicktime' ||
    clean === 'application/octet-stream';
  if (!allowedLensation) {
    throw new Error('Lensation uploads only allow image, RAW, PDF, ZIP, or MP4/MOV files.');
  }
  return clean;
}

export function sanitizeFileSize(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(2_000_000_000, Math.round(num));
}
