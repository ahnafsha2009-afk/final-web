import React, { useId, useMemo } from 'react';
import QRCode from 'qrcode';

export type TicketStatus = 'valid' | 'checked_in' | 'cancelled' | 'pending' | 'vip';

export interface TicketSegment {
  id?: string;
  name: string;
  category?: string;
  code?: string;
  fee: number;
}

export interface TicketCrypto {
  hash1: number;
  hash2: number;
  digest16: string;
  shortCheck: string;
  lockCode: string;
  secCode: string;
  keyHex: string;
  phase: number;
  matrix: boolean[][];
}

export interface TicketSvgProps {
  ticketId?: string;
  participantName?: string;
  institution?: string;
  venue?: string;
  batch?: string;
  maskedEmail?: string;
  accessTier?: string;
  passLabel?: string;
  eyebrowText?: string;
  footerRight?: string;
  stubTitle?: string;
  teamSubline?: string;
  festivalDates?: string;
  stubCallout?: string;
  issuedDate?: string;
  totalPaid?: number;
  segments?: TicketSegment[];
  qrValue?: string;
  status?: TicketStatus;
  day1Checked?: boolean;
  day2Checked?: boolean;
  onToggleDay?: (day: 1 | 2) => void;
  showVipRibbon?: boolean;
  ndcLogoSrc?: string;
  ndobacLogoSrc?: string;
  naf9ShieldSrc?: string;
  className?: string;
  style?: React.CSSProperties;
}

const FONT_DISPLAY = '"Fraunces", Georgia, "Times New Roman", serif';
const FONT_UI = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

const PALETTE = {
  titleColor: '#2C0F12',
  eyebrowColor: '#8B262D',
  metaColor: '#665254',
  labelColor: '#846D6F',
  valueColor: '#1B1012',
  goldText: '#6B1E23',
  panelBg: 'rgba(107, 30, 35, 0.045)',
  panelBorder: 'rgba(107, 30, 35, 0.22)',
  divider: 'rgba(107, 30, 35, 0.18)',
  frameStroke: 'rgba(107, 30, 35, 0.24)',
  segmentBg: '#FFFFFF',
  segmentBorder: '#CFC3B2',
  segmentTitle: '#231315',
  segmentMeta: '#6B1E23',
  totalColor: '#136031',
  sealColor: '#6B1E23',
  sealAccent: '#C99A42',
  barcodeColor: 'rgba(44, 15, 18, 0.44)',
  perfStroke: '#B9AC9C',
} as const;

const DEFAULT_SEGMENTS: TicketSegment[] = [
  { name: 'Lensation', category: 'Outdoor', code: 'NAF-2027-LN204', fee: 200 },
  { name: 'Glyph Matrix', category: 'Indoor', code: 'NAF-2027-61C8C1', fee: 200 },
  { name: 'Adventure Quiz', category: 'Indoor', code: 'NAF-2027-QZ108', fee: 150 },
  { name: 'Treasure Hunt', category: 'Outdoor', code: 'NAF-2027-TH319', fee: 300 },
  { name: 'Wall Climbing', category: 'Outdoor', code: 'NAF-2027-WC211', fee: 250 },
  { name: 'Campfire Pass', category: 'Night Event', code: 'NAF-2027-CF501', fee: 400 },
];

const STATUS_META: Record<TicketStatus, { label: string; bg: string; fg: string; border: string }> = {
  valid: { label: 'VALID PASS', bg: '#0E6B40', fg: '#FFFFFF', border: '#0A5231' },
  vip: { label: 'VIP ACCESS', bg: '#7A5410', fg: '#FFF6DE', border: '#C99A42' },
  checked_in: { label: 'CHECKED IN', bg: '#1D4E89', fg: '#FFFFFF', border: '#143866' },
  pending: { label: 'PENDING', bg: '#92400E', fg: '#FEF3C7', border: '#78350F' },
  cancelled: { label: 'CANCELLED', bg: '#7F1D1D', fg: '#FEE2E2', border: '#450A0A' },
};

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function murmurMix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function toHex(n: number, len = 8): string {
  return (n >>> 0).toString(16).toUpperCase().padStart(len, '0').slice(-len);
}

/**
 * Deterministic cryptographic-style signature bundle used across the ticket's
 * security ribbons, nameplate lock, hologram, notary stamp, and 10x10 DataMatrix.
 */
export function computeTicketCrypto(params: {
  ticketId: string;
  participantName: string;
  institution: string;
  batch: string;
  totalPaid: number;
  segments: TicketSegment[];
  festivalDates: string;
  qrValue?: string;
}): TicketCrypto {
  const segSeed = params.segments
    .map((s) => `${s.code ?? s.name}:${s.fee}`)
    .join(',');
  const serverTokenPart = params.qrValue ? `|${params.qrValue}` : '';
  const payload = `${params.ticketId}|${params.participantName}|${params.institution}|${params.batch}|${totalPaidOrZero(params.totalPaid)}|${segSeed}|${params.festivalDates}${serverTokenPart}`;

  const hash1 = murmurMix32(fnv1a32(payload, 0x811c9dc5));
  const hash2 = murmurMix32(fnv1a32(`${payload}#IX27`, 0x9e3779b9 ^ hash1));
  const hash3 = murmurMix32(hash1 ^ Math.imul(hash2, 0x45d9f3b));
  const hash4 = murmurMix32(hash2 ^ Math.imul(hash3, 0x27d4eb2f));

  const h1 = toHex(hash1, 4);
  const h2 = toHex(hash2, 4);
  const h3 = toHex(hash3, 4);
  const h4 = toHex(hash4, 4);
  const digest16 = `${h1}-${h2}-${h3}-${h4}`;
  const shortCheck = h1;
  const serialSuffix = params.ticketId.replace(/^[^-]+-/, '').slice(0, 6).toUpperCase() || h2;
  const lockCode = `LOCK:${toHex(hash1, 6)}·${toHex(hash2, 4)}`;
  const secCode = `SEC-${serialSuffix}`;
  const keyHex = toHex(hash3, 4);
  const phase = ((hash1 & 0xffff) / 0xffff) * Math.PI * 2;

  // Deterministic 10x10 DataMatrix-style pattern with L-finder solid border and alternating timing edges
  const size = 10;
  const matrix: boolean[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      if (c === 0 || r === size - 1) return true; // Solid L-finder
      if (r === 0) return c % 2 === 0; // Top timing edge
      if (c === size - 1) return r % 2 === 1; // Right timing edge
      const bitIdx = (r - 1) * 8 + (c - 1);
      const word = bitIdx < 32 ? hash1 : hash2;
      const mixed = word ^ Math.imul(bitIdx + 1, 0x9e3779b9);
      return ((mixed >>> (bitIdx % 24)) & 1) === 1;
    }),
  );

  return { hash1, hash2, digest16, shortCheck, lockCode, secCode, keyHex, phase, matrix };
}

function totalPaidOrZero(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

/**
 * Exact die-cut silhouette matching the official ticket preview:
 * - Rounded convex outer corners (r = 34)
 * - Clean straight left & right vertical edges
 * - Deep semicircular concave side thumb notches centered at y = 236 (r = 24)
 * - Semicircular concave perforation tear notches at x = 656 top & bottom (r = 16)
 */
function buildDieCutPath(): string {
  const w = 920;
  const h = 472;
  const c = 34;
  const sr = 16; // top/bottom tear-seam notch radius
  const nr = 24; // left/right side thumb notch radius
  const midY = h / 2; // 236

  return [
    `M ${c} 0`,
    `L ${656 - sr} 0`,
    `A ${sr} ${sr} 0 0 0 ${656 + sr} 0`,
    `L ${w - c} 0`,
    `A ${c} ${c} 0 0 1 ${w} ${c}`,
    `L ${w} ${midY - nr}`,
    `A ${nr} ${nr} 0 0 0 ${w} ${midY + nr}`,
    `L ${w} ${h - c}`,
    `A ${c} ${c} 0 0 1 ${w - c} ${h}`,
    `L ${656 + sr} ${h}`,
    `A ${sr} ${sr} 0 0 0 ${656 - sr} ${h}`,
    `L ${c} ${h}`,
    `A ${c} ${c} 0 0 1 0 ${h - c}`,
    `L 0 ${midY + nr}`,
    `A ${nr} ${nr} 0 0 0 0 ${midY - nr}`,
    `L 0 ${c}`,
    `A ${c} ${c} 0 0 1 ${c} 0`,
    'Z',
  ].join(' ');
}

const DIE_CUT_PATH = buildDieCutPath();

const PERF_HOLES = Array.from({ length: 21 }, (_, i) => 34 + (i * (438 - 34)) / 20);

function fitFontSize(text: string, maxChars: number, baseSize: number, minSize: number): number {
  const len = text.trim().length;
  if (len <= maxChars) return baseSize;
  const scaled = (baseSize * maxChars) / len;
  return Math.max(minSize, Number(scaled.toFixed(2)));
}

function buildSpirographPath(
  cx: number,
  cy: number,
  R: number,
  r: number,
  d: number,
  steps: number,
  phase: number,
): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2 * 4 + phase;
    const k = (R - r) / r;
    const x = cx + (R - r) * Math.cos(t) + d * Math.cos(k * t);
    const y = cy + (R - r) * Math.sin(t) - d * Math.sin(k * t);
    pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildGuillocheRibbonPaths(
  x0: number,
  y0: number,
  width: number,
  height: number,
  phase: number,
): string[] {
  const lines = 7;
  const steps = 90;
  const midY = y0 + height / 2;
  const paths: string[] = [];
  for (let l = 0; l < lines; l++) {
    const offset = (l - (lines - 1) / 2) * 14;
    const ampA = 22 + (l % 3) * 7;
    const ampB = 11 + ((l + 1) % 2) * 5;
    const pts: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = x0 + u * width;
      const y =
        midY +
        offset +
        Math.sin(u * Math.PI * 6 + phase + l * 0.42) * ampA +
        Math.cos(u * Math.PI * 14 - phase * 0.7 + l * 0.28) * ampB;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    paths.push(pts.join(' '));
  }
  return paths;
}

function buildBarcodeBars(seedText: string, totalWidth: number): Array<{ x: number; w: number }> {
  const bars: Array<{ x: number; w: number }> = [];
  let h = fnv1a32(seedText, 0x2f6e2b1);
  let x = 0;
  while (x < totalWidth - 2) {
    h = murmurMix32(h ^ (x * 131 + 17));
    const w = 1 + (h & 3) * 0.75;
    const gap = 1.1 + ((h >>> 4) & 3) * 0.65;
    if (x + w <= totalWidth) {
      bars.push({ x: Number(x.toFixed(2)), w: Number(w.toFixed(2)) });
    }
    x += w + gap;
  }
  return bars;
}

function buildQrMatrix(value: string): boolean[][] {
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const data = qr.modules.data;
    return Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, (_, c) => Boolean(data[r * size + c])),
    );
  } catch {
    return Array.from({ length: 21 }, (_, r) =>
      Array.from({ length: 21 }, (_, c) => (r + c) % 2 === 0),
    );
  }
}

function NafShieldEmblem({
  x,
  y,
  size,
  src,
  opacity = 1,
}: {
  x: number;
  y: number;
  size: number;
  src: string;
  opacity?: number;
}) {
  const height = Number(((size * 288) / 247).toFixed(2));
  return (
    <image
      href={src}
      x={x}
      y={y}
      width={size}
      height={height}
      opacity={opacity}
      preserveAspectRatio="xMidYMid meet"
    />
  );
}

function CornerDiamond({ cx, cy, r = 2.6, fill = '#C99A42' }: { cx: number; cy: number; r?: number; fill?: string }) {
  return (
    <polygon
      points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}
      fill={fill}
    />
  );
}

function CornerMoireLatheFans({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const radii = [8, 12, 16, 20];
  const corners = [
    { cx: x, cy: y, start: 0, end: Math.PI / 2 },
    { cx: x + w, cy: y, start: Math.PI / 2, end: Math.PI },
    { cx: x + w, cy: y + h, start: Math.PI, end: (3 * Math.PI) / 2 },
    { cx: x, cy: y + h, start: (3 * Math.PI) / 2, end: Math.PI * 2 },
  ];
  return (
    <g opacity="0.48" pointerEvents="none">
      {corners.map((corner, ci) =>
        radii.map((r, ri) => {
          const sx = corner.cx + Math.cos(corner.start) * r;
          const sy = corner.cy + Math.sin(corner.start) * r;
          const ex = corner.cx + Math.cos(corner.end) * r;
          const ey = corner.cy + Math.sin(corner.end) * r;
          return (
            <path
              key={`${ci}-${ri}`}
              d={`M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${r} ${r} 0 0 1 ${ex.toFixed(1)} ${ey.toFixed(1)}`}
              fill="none"
              stroke={ri % 2 === 0 ? '#C99A42' : PALETTE.frameStroke}
              strokeWidth="0.6"
            />
          );
        }),
      )}
      {/* Midpoint crosshairs */}
      {[
        { cx: x + w / 2, cy: y },
        { cx: x + w / 2, cy: y + h },
      ].map((m, i) => (
        <g key={i} stroke="#C99A42" strokeWidth="0.7" opacity="0.82">
          <circle cx={m.cx} cy={m.cy} r="3.4" fill="none" />
          <line x1={m.cx - 6.5} y1={m.cy} x2={m.cx + 6.5} y2={m.cy} />
          <line x1={m.cx} y1={m.cy - 6.5} x2={m.cx} y2={m.cy + 6.5} />
        </g>
      ))}
    </g>
  );
}

function SeeThroughRegistrationMark({ cx, cy, r = 6.2 }: { cx: number; cy: number; r?: number }) {
  return (
    <g transform={`translate(${cx}, ${cy})`} opacity="0.42">
      <circle r={r} fill="none" stroke="#6B1E23" strokeWidth="0.7" />
      <circle r={r * 0.56} fill="none" stroke="#C99A42" strokeWidth="0.6" />
      <line x1={-r - 2} y1={0} x2={r + 2} y2={0} stroke="#6B1E23" strokeWidth="0.55" />
      <line x1={0} y1={-r - 2} x2={0} y2={r + 2} stroke="#6B1E23" strokeWidth="0.55" />
      <path d={`M 0 ${-r * 0.56} A ${r * 0.56} ${r * 0.56} 0 0 1 ${r * 0.56} 0 L 0 0 Z`} fill="#6B1E23" opacity="0.35" />
      <path d={`M 0 ${r * 0.56} A ${r * 0.56} ${r * 0.56} 0 0 1 ${-r * 0.56} 0 L 0 0 Z`} fill="#C99A42" opacity="0.45" />
    </g>
  );
}

function WindowedSecurityThread({ idPrefix }: { idPrefix: string }) {
  const x = 646.5;
  const y = 14;
  const len = 444;
  const thick = 5.4;
  const windows = 6;
  const winH = 44;
  const gap = (len - windows * winH) / (windows + 1);

  return (
    <g pointerEvents="none">
      {/* Embedded thread shadow strip */}
      <rect x={x} y={y} width={thick} height={len} fill="rgba(107, 30, 35, 0.08)" />
      {Array.from({ length: windows }, (_, i) => {
        const wy = y + gap + i * (winH + gap);
        return (
          <g key={i}>
            <rect
              x={x - 0.3}
              y={wy}
              width={thick + 0.6}
              height={winH}
              rx={1.2}
              fill={`url(#${idPrefix}-thread-foil)`}
              stroke="rgba(143, 97, 17, 0.38)"
              strokeWidth="0.4"
            />
            <text
              x={x + thick / 2 + 1.15}
              y={wy + winH / 2}
              textAnchor="middle"
              fill="#3B0F14"
              opacity="0.72"
              fontFamily={FONT_MONO}
              fontSize="3.4"
              fontWeight="700"
              letterSpacing="0.06em"
              transform={`rotate(-90 ${x + thick / 2 + 1.15} ${wy + winH / 2})`}
            >
              IX NAF · 2027
            </text>
          </g>
        );
      })}
    </g>
  );
}

function SecurityPaperFibers({ hash1, hash2 }: { hash1: number; hash2: number }) {
  const fibers = useMemo(() => {
    const colors = ['#7A1F28', '#B88121', '#2B6E75'];
    const arr: Array<{ x1: number; y1: number; qx: number; qy: number; x2: number; y2: number; color: string }> = [];
    let seed = hash1 ^ 0x5bd1e995;
    for (let i = 0; i < 36; i++) {
      seed = murmurMix32(seed ^ (i * 0x9e3779b9) ^ hash2);
      const x1 = 84 + (seed % 812);
      const y1 = 18 + ((seed >>> 10) % 436);
      const angle = ((seed >>> 18) % 360) * (Math.PI / 180);
      const len = 4.5 + ((seed >>> 26) % 48) / 10;
      const curve = (((seed >>> 4) % 7) - 3) * 0.75;
      const x2 = x1 + Math.cos(angle) * len;
      const y2 = y1 + Math.sin(angle) * len;
      const qx = (x1 + x2) / 2 - Math.sin(angle) * curve;
      const qy = (y1 + y2) / 2 + Math.cos(angle) * curve;
      arr.push({ x1, y1, qx, qy, x2, y2, color: colors[i % colors.length] });
    }
    return arr;
  }, [hash1, hash2]);

  return (
    <g opacity="0.24" pointerEvents="none">
      {fibers.map((f, i) => (
        <path
          key={i}
          d={`M ${f.x1.toFixed(1)} ${f.y1.toFixed(1)} Q ${f.qx.toFixed(1)} ${f.qy.toFixed(1)} ${f.x2.toFixed(1)} ${f.y2.toFixed(1)}`}
          fill="none"
          stroke={f.color}
          strokeWidth="0.5"
          strokeLinecap="round"
        />
      ))}
    </g>
  );
}

function HighSecurityNamePlate({
  idPrefix,
  name,
  ticketId,
  secCode,
  lockCode,
  keyHex,
  shortCheck,
  phase,
}: {
  idPrefix: string;
  name: string;
  ticketId: string;
  secCode: string;
  lockCode: string;
  keyHex: string;
  shortCheck: string;
  phase: number;
}) {
  const x = 92;
  const topY = 180;
  const w = 252;
  const zoneH = 35;
  const displayName = name.toUpperCase().slice(0, 28);
  const fontSize = fitFontSize(displayName, 12, 24.5, 13);
  const microBottom = `${displayName} · ${ticketId} · ${secCode} · ${displayName} · ${ticketId}`;
  const microTop = `VERIFIED · ${displayName} · KEY:${keyHex} · ${shortCheck} · NDOBAC-IX-2027 · ${ticketId}`;

  const { bgWaves, overprintWaves, miniRosette, nameBars } = useMemo(() => {
    const bg: string[] = [];
    for (let i = 0; i < 6; i++) {
      const baseY = topY + 6 + i * 4.5;
      const pts: string[] = [];
      for (let s = 0; s <= 56; s++) {
        const u = s / 56;
        const px = x + u * w;
        const py = baseY + Math.sin(u * Math.PI * 7 + phase + i * 0.55) * 3.8;
        pts.push(`${s === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
      }
      bg.push(pts.join(' '));
    }
    for (let i = 0; i < 6; i++) {
      const baseY = topY + 5 + i * 4.8;
      const pts: string[] = [];
      for (let s = 0; s <= 56; s++) {
        const u = s / 56;
        const px = x + u * w;
        const py = baseY + Math.cos(u * Math.PI * 11 - phase * 0.8 + i * 0.7) * 2.9;
        pts.push(`${s === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
      }
      bg.push(pts.join(' '));
    }

    // 4 continuous fine-line overprint waves weaving directly OVER the dark letterforms
    const over: string[] = [];
    for (let i = 0; i < 4; i++) {
      const baseY = topY + 11.5 + i * 4.3;
      const pts: string[] = [];
      for (let s = 0; s <= 72; s++) {
        const u = s / 72;
        const px = x + u * w;
        const py =
          baseY +
          Math.sin(u * Math.PI * 9 + phase * 1.15 + i * 1.1) * 3.1 +
          Math.cos(u * Math.PI * 17 - phase * 0.6 + i * 0.5) * 1.1;
        pts.push(`${s === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
      }
      over.push(pts.join(' '));
    }

    const ros = buildSpirographPath(x + w - 58, topY + 17.5, 16, 5, 10, 120, phase);
    const bars = buildBarcodeBars(`${displayName}|${ticketId}|${lockCode}`, 24);
    return { bgWaves: bg, overprintWaves: over, miniRosette: ros, nameBars: bars };
  }, [phase, displayName, ticketId, lockCode]);

  const inkPatternId = `${idPrefix}-np-ink`;
  const overHatchId = `${idPrefix}-np-over-hatch`;
  const revHatchId = `${idPrefix}-np-rev-hatch`;

  return (
    <g>
      <defs>
        <clipPath id={`${idPrefix}-nameplate-clip`}>
          <rect x={x} y={topY} width={w} height={zoneH} rx={3} />
        </clipPath>
        {/* Intaglio line-engraved dark ink texture so plain font typing can never match */}
        <pattern id={inkPatternId} width="4" height="2.4" patternUnits="userSpaceOnUse" patternTransform="rotate(-14)">
          <rect width="4" height="2.4" fill="#2A0B10" />
          <line x1="0" y1="0.8" x2="4" y2="0.8" stroke="#5A1C24" strokeWidth="0.45" />
          <line x1="0" y1="1.9" x2="4" y2="1.9" stroke="#C99A42" strokeWidth="0.18" opacity="0.55" />
        </pattern>
        {/* Counter-angle hatch for double diamond background */}
        <pattern id={revHatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)">
          <line x1="0" y1="0" x2="0" y2="5" stroke="#6B1E23" strokeWidth="0.42" />
        </pattern>
        {/* Delicate foreground security veil passing directly over letterforms */}
        <pattern id={overHatchId} width="6.5" height="6.5" patternUnits="userSpaceOnUse" patternTransform="rotate(26)">
          <line x1="0" y1="0" x2="0" y2="6.5" stroke="#F6E3B4" strokeWidth="0.42" opacity="0.5" />
          <line x1="3.25" y1="0" x2="3.25" y2="6.5" stroke="#B88732" strokeWidth="0.28" opacity="0.42" />
        </pattern>
      </defs>

      {/* Recessed parchment-gold security nameplate */}
      <rect
        x={x}
        y={topY}
        width={w}
        height={zoneH}
        rx={3}
        fill="rgba(201, 154, 66, 0.07)"
        stroke="rgba(184, 135, 50, 0.48)"
        strokeWidth="0.72"
      />
      <rect
        x={x + 1.5}
        y={topY + 1.5}
        width={w - 3}
        height={zoneH - 3}
        rx={2}
        fill="none"
        stroke="rgba(107, 30, 35, 0.16)"
        strokeWidth="0.4"
        strokeDasharray="1.8 1.5"
      />

      <g clipPath={`url(#${idPrefix}-nameplate-clip)`}>
        {/* Double-angle diamond crosshatch background */}
        <rect x={x} y={topY} width={w} height={zoneH} fill={`url(#${idPrefix}-np-hatch)`} opacity="0.34" />
        <rect x={x} y={topY} width={w} height={zoneH} fill={`url(#${revHatchId})`} opacity="0.18" />

        {/* 6 sinusoidal + 6 counter-phase moiré curves */}
        {bgWaves.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={i < 6 ? '#B88732' : '#6B1E23'}
            strokeWidth="0.42"
            opacity={i < 6 ? 0.34 : 0.18}
          />
        ))}

        {/* Right-side banknote rosette filling empty zone */}
        <path d={miniRosette} fill="none" stroke="#6B1E23" strokeWidth="0.4" opacity="0.2" />

        {/* -7° ghost watermark */}
        <text
          x={x + w / 2 - 14}
          y={topY + 23.5}
          textAnchor="middle"
          fill="#6B1E23"
          opacity="0.085"
          fontFamily={FONT_DISPLAY}
          fontSize="20"
          fontWeight="800"
          letterSpacing="0.14em"
          transform={`rotate(-7 ${x + w / 2 - 14} ${topY + 18})`}
        >
          {displayName}
        </text>

        {/* Mini name-bound verification barcode on far right */}
        <g transform={`translate(${x + w - 29}, ${topY + 7.5})`} opacity="0.46">
          {nameBars.map((b, i) => (
            <rect key={i} x={b.x} y={0} width={b.w} height={19} fill="#3B0F14" />
          ))}
        </g>

        {/* 4-layer intaglio-engraved italic display name */}
        <g fontFamily={FONT_DISPLAY} fontSize={fontSize} fontStyle="italic" fontWeight="800" letterSpacing="0.04em">
          <text x={x + 6.9} y={205.2} fill="rgba(255, 253, 248, 0.92)">
            {displayName}
          </text>
          <text x={x + 5.7} y={203.7} fill="rgba(201, 154, 66, 0.42)">
            {displayName}
          </text>
          <text x={x + 6} y={204.2} fill="none" stroke="#F8E7CD" strokeWidth="0.85" opacity="0.6">
            {displayName}
          </text>
          <text x={x + 6} y={204} fill={`url(#${inkPatternId})`}>
            {displayName}
          </text>
        </g>

        {/* === FOREGROUND ANTI-FORGERY OVERPRINT LAYERS (DIRECTLY OVER TEXT) === */}
        {/* Diagonal luminous security hairline veil sweeping over the letters */}
        <rect
          x={x}
          y={topY}
          width={w}
          height={zoneH}
          fill={`url(#${overHatchId})`}
          opacity="0.52"
          pointerEvents="none"
        />

        {/* 4 continuous sinusoidal guilloché ribbons weaving directly across AHNAF glyphs */}
        {overprintWaves.map((d, i) => (
          <path
            key={`ov-${i}`}
            d={d}
            fill="none"
            stroke={i % 2 === 0 ? '#E8C574' : '#FDF4DC'}
            strokeWidth={i % 2 === 0 ? '0.52' : '0.42'}
            opacity={i % 2 === 0 ? '0.62' : '0.52'}
            pointerEvents="none"
          />
        ))}
        {/* Counter crimson micro-security thread intersecting the mid-stroke of every letter */}
        <path
          d={`M ${x} ${topY + 19.5} Q ${x + 42} ${topY + 14.2} ${x + 84} ${topY + 19.5} T ${x + 168} ${topY + 19.5} T ${x + w} ${topY + 19.5}`}
          fill="none"
          stroke="#7A1F28"
          strokeWidth="0.38"
          strokeDasharray="2.2 1.2"
          opacity="0.46"
          pointerEvents="none"
        />

        {/* Subtle overprinted verification stamp embedded across the letter zone */}
        <text
          x={x + 10}
          y={topY + 17.5}
          fill="#F5DC9B"
          opacity="0.28"
          fontFamily={FONT_MONO}
          fontSize="3.1"
          fontWeight="800"
          letterSpacing="0.22em"
          pointerEvents="none"
        >
          {`${shortCheck} · ${keyHex} · ${shortCheck} · ${keyHex} · ${shortCheck} · ${keyHex}`}
        </text>
      </g>

      {/* Top & bottom precision micro-print rails */}
      <line x1={x} y1={topY + 4.4} x2={x + w} y2={topY + 4.4} stroke="rgba(184, 135, 50, 0.24)" strokeWidth="0.35" />
      <text
        x={x + 3}
        y={topY + 3.4}
        fill="#6B1E23"
        opacity="0.58"
        fontFamily={FONT_MONO}
        fontSize="2.85"
        fontWeight="700"
        letterSpacing="0.06em"
        textLength={w - 6}
        lengthAdjust="spacingAndGlyphs"
      >
        {microTop}
      </text>

      <line x1={x} y1={topY + zoneH - 4.4} x2={x + w} y2={topY + zoneH - 4.4} stroke="rgba(184, 135, 50, 0.3)" strokeWidth="0.4" />
      <text
        x={x + 2.5}
        y={topY + zoneH - 1.3}
        fill="#6B1E23"
        opacity="0.62"
        fontFamily={FONT_MONO}
        fontSize="3.15"
        fontWeight="700"
        letterSpacing="0.04em"
        textLength={w - 86}
        lengthAdjust="spacingAndGlyphs"
      >
        {microBottom}
      </text>
      <text
        x={x + w - 2.5}
        y={topY + zoneH - 1.3}
        textAnchor="end"
        fill="#6B1E23"
        opacity="0.88"
        fontFamily={FONT_MONO}
        fontSize="3.6"
        fontWeight="800"
        letterSpacing="0.05em"
      >
        {lockCode}
      </text>

      {/* 4-corner precision caliper registration crosshairs */}
      {[
        { cx: x, cy: topY },
        { cx: x + w, cy: topY },
        { cx: x, cy: topY + zoneH },
        { cx: x + w, cy: topY + zoneH },
      ].map((c, idx) => (
        <g key={idx} stroke="#B88732" strokeWidth="0.68" opacity="0.82">
          <line x1={c.cx - 4} y1={c.cy} x2={c.cx + 4} y2={c.cy} />
          <line x1={c.cx} y1={c.cy - 4} x2={c.cx} y2={c.cy + 4} />
        </g>
      ))}
    </g>
  );
}

function HolographicKinegramPatch({
  idPrefix,
  cx,
  cy,
  size = 34,
  shortCheck,
}: {
  idPrefix: string;
  cx: number;
  cy: number;
  size?: number;
  shortCheck: string;
}) {
  const r = size / 2;
  const octagon = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4 - Math.PI / 8;
    return `${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}`;
  }).join(' ');

  return (
    <g transform={`translate(${cx}, ${cy})`}>
      <defs>
        <clipPath id={`${idPrefix}-kine-clip`}>
          <polygon points={octagon} />
        </clipPath>
      </defs>
      <polygon
        points={octagon}
        fill={`url(#${idPrefix}-kinegram)`}
        stroke="#B88732"
        strokeWidth="0.95"
      />
      <g clipPath={`url(#${idPrefix}-kine-clip)`}>
        <rect x={-r} y={-r} width={size} height={size} fill={`url(#${idPrefix}-kine-grating)`} opacity="0.34" />
        {/* 24 radial diffraction lines */}
        {Array.from({ length: 24 }, (_, i) => {
          const a = (i * Math.PI * 2) / 24;
          return (
            <line
              key={i}
              x1={0}
              y1={0}
              x2={(Math.cos(a) * r * 1.1).toFixed(1)}
              y2={(Math.sin(a) * r * 1.1).toFixed(1)}
              stroke="#FFFFFF"
              strokeWidth="0.35"
              opacity={i % 2 === 0 ? 0.55 : 0.25}
            />
          );
        })}
        {/* Concentric rings */}
        {[6, 10, 14].map((rr) => (
          <circle key={rr} r={rr} fill="none" stroke="rgba(44, 15, 18, 0.22)" strokeWidth="0.4" />
        ))}
      </g>
      <polygon
        points={Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4 - Math.PI / 8;
          return `${(Math.cos(a) * (r - 2)).toFixed(2)},${(Math.sin(a) * (r - 2)).toFixed(2)}`;
        }).join(' ')}
        fill="none"
        stroke="rgba(255, 255, 255, 0.65)"
        strokeWidth="0.45"
      />
      {/* Center security emblem */}
      <circle r="7.4" fill="rgba(255, 253, 248, 0.78)" stroke="#6B1E23" strokeWidth="0.45" />
      <text y="-6.8" textAnchor="middle" fill="#3B0F14" fontFamily={FONT_UI} fontSize="3.4" fontWeight="800" letterSpacing="0.06em">
        IX NAF
      </text>
      <text y="1.4" textAnchor="middle" fill="#6B1E23" fontFamily={FONT_UI} fontSize="3.6" fontWeight="800" letterSpacing="0.08em">
        AUTH
      </text>
      <text y="9.8" textAnchor="middle" fill="#3B0F14" fontFamily={FONT_MONO} fontSize="3.1" fontWeight="700">
        {shortCheck}
      </text>
    </g>
  );
}

function FormalSecurityStamp({
  idPrefix,
  cx,
  cy,
  radius = 38,
  secCode,
  keyHex,
}: {
  idPrefix: string;
  cx: number;
  cy: number;
  radius?: number;
  secCode: string;
  keyHex: string;
}) {
  const scale = radius / 42;
  const topArcId = `${idPrefix}-stamp-top`;
  const bottomArcId = `${idPrefix}-stamp-bottom`;

  return (
    <g transform={`translate(${cx}, ${cy}) rotate(-5) scale(${scale})`}>
      <defs>
        <path id={topArcId} d="M -31 0 A 31 31 0 1 1 31 0" />
        <path id={bottomArcId} d="M -32.5 2 A 32.5 32.5 0 0 0 32.5 2" />
        <clipPath id={`${idPrefix}-stamp-inner`}>
          <circle r="24.8" />
        </clipPath>
      </defs>

      {/* Outer translucent paper backing */}
      <circle r="41.8" fill="rgba(255, 253, 248, 0.56)" />
      {/* Double bezel */}
      <circle r="41.2" fill="none" stroke={PALETTE.sealColor} strokeWidth="1.5" />
      <circle r="37.4" fill="none" stroke={PALETTE.sealColor} strokeWidth="0.7" />
      <circle r="25.2" fill="none" stroke={PALETTE.sealColor} strokeWidth="0.9" />

      {/* 60 vernier perimeter ticks */}
      {Array.from({ length: 60 }, (_, i) => {
        const a = (i * Math.PI * 2) / 60;
        const rIn = i % 5 === 0 ? 37.8 : 39.1;
        const rOut = 41.0;
        return (
          <line
            key={i}
            x1={(Math.cos(a) * rIn).toFixed(2)}
            y1={(Math.sin(a) * rIn).toFixed(2)}
            x2={(Math.cos(a) * rOut).toFixed(2)}
            y2={(Math.sin(a) * rOut).toFixed(2)}
            stroke={PALETTE.sealColor}
            strokeWidth={i % 5 === 0 ? '0.65' : '0.35'}
          />
        );
      })}

      {/* Compass pips */}
      {[
        [0, -30.5],
        [30.5, 0],
        [0, 30.5],
        [-30.5, 0],
      ].map(([px, py], i) => (
        <circle key={i} cx={px} cy={py} r="1.1" fill={PALETTE.sealAccent} />
      ))}

      {/* Inner crosshatch + 6 lathe rings */}
      <g clipPath={`url(#${idPrefix}-stamp-inner)`}>
        <rect x="-26" y="-26" width="52" height="52" fill={`url(#${idPrefix}-stamp-hatch)`} opacity="0.22" />
        {[12, 14.5, 17, 19.5, 22, 24.2].map((rr, i) => (
          <circle
            key={rr}
            r={rr}
            fill="none"
            stroke={i % 2 === 0 ? PALETTE.sealAccent : PALETTE.sealColor}
            strokeWidth="0.35"
            opacity="0.45"
          />
        ))}
      </g>

      {/* Curved perimeter text */}
      <text fill={PALETTE.sealColor} fontFamily={FONT_UI} fontSize="4.6" fontWeight="800" letterSpacing="0.09em">
        <textPath href={`#${topArcId}`} startOffset="50%" textAnchor="middle">
          NOTRE DAME COLLEGE · NDOBAC
        </textPath>
      </text>
      <text fill={PALETTE.sealColor} fontFamily={FONT_UI} fontSize="4.4" fontWeight="700" letterSpacing="0.08em">
        <textPath href={`#${bottomArcId}`} startOffset="50%" textAnchor="middle">
          HIGH SECURITY SEAL · 2027
        </textPath>
      </text>

      {/* Center club stamp info */}
      <text y="-13.6" textAnchor="middle" fill={PALETTE.sealColor} fontFamily={FONT_DISPLAY} fontSize="6.6" fontWeight="800" letterSpacing="0.08em">
        IX NAF
      </text>
      <text y="-8.4" textAnchor="middle" fill="#8B262D" fontFamily={FONT_UI} fontSize="4.2" fontWeight="700" letterSpacing="0.14em">
        EST. 1966
      </text>

      {/* Horizontal VERIFIED ribbon */}
      <rect x="-38" y="-6.2" width="76" height="13" rx="2" fill="#FFFDF8" stroke={PALETTE.sealColor} strokeWidth="1.2" />
      <rect x="-36.2" y="-4.5" width="72.4" height="9.6" rx="1.2" fill="none" stroke={PALETTE.sealAccent} strokeWidth="0.55" />
      <text y="2.8" textAnchor="middle" fill={PALETTE.sealColor} fontFamily={FONT_UI} fontSize="7.4" fontWeight="900" letterSpacing="0.18em">
        VERIFIED
      </text>

      {/* Bottom security serial & key */}
      <text y="13.5" textAnchor="middle" fill={PALETTE.sealColor} fontFamily={FONT_MONO} fontSize="4.6" fontWeight="700" letterSpacing="0.05em">
        {secCode}
      </text>
      <text y="18.8" textAnchor="middle" fill="#8B262D" fontFamily={FONT_MONO} fontSize="4" fontWeight="700" letterSpacing="0.08em">
        KEY:{keyHex}
      </text>
    </g>
  );
}

function CryptographicDataMatrix({
  x,
  y,
  size,
  matrix,
}: {
  x: number;
  y: number;
  size: number;
  matrix: boolean[][];
}) {
  const n = matrix.length;
  const cell = size / n;
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect width={size} height={size} fill="#FFFFFF" stroke="rgba(44, 15, 18, 0.25)" strokeWidth="0.5" rx={1} />
      {matrix.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect
              key={`${r}-${c}`}
              x={(c * cell + 0.2).toFixed(2)}
              y={(r * cell + 0.2).toFixed(2)}
              width={(cell - 0.1).toFixed(2)}
              height={(cell - 0.1).toFixed(2)}
              fill="#1B1012"
            />
          ) : null,
        ),
      )}
    </g>
  );
}

function VipGoldRibbonOverlay({ idPrefix }: { idPrefix: string }) {
  return (
    <g pointerEvents="none">
      {/* 4px inset gold perimeter */}
      <path
        d={DIE_CUT_PATH}
        fill="none"
        stroke={`url(#${idPrefix}-brass-line)`}
        strokeWidth="3.5"
        opacity="0.78"
        transform="translate(4 4) scale(0.9913 0.983)"
      />
      {/* Corner 24k diagonal ribbon */}
      <polygon
        points="805,0 862,0 920,58 920,115"
        fill={`url(#${idPrefix}-vip-gold)`}
        stroke="#8F6111"
        strokeWidth="0.7"
      />
      <line x1="812" y1="0" x2="920" y2="108" stroke="#FFF6D6" strokeWidth="0.75" opacity="0.82" />
      <line x1="855" y1="0" x2="920" y2="65" stroke="#6F4708" strokeWidth="0.65" opacity="0.65" />
      <g transform="translate(876 44) rotate(45)" textAnchor="middle">
        {/* 3-layer embossed text */}
        <text y="-1.2" fontFamily={FONT_UI} fontSize="8.8" fontWeight="900" letterSpacing="0.08em" fill="#FFF8DC" opacity="0.75">
          ★ VIP GOLD ★
        </text>
        <text y="0.4" fontFamily={FONT_UI} fontSize="8.8" fontWeight="900" letterSpacing="0.08em" fill="#5D3A07" opacity="0.5">
          ★ VIP GOLD ★
        </text>
        <text y="-0.4" fontFamily={FONT_UI} fontSize="8.8" fontWeight="900" letterSpacing="0.08em" fill="#321D03">
          ★ VIP GOLD ★
        </text>
        <text y="9.2" fontFamily={FONT_UI} fontSize="5.2" fontWeight="800" letterSpacing="0.22em" fill="#4A2D05">
          TIER ACCESS
        </text>
      </g>
    </g>
  );
}

export const TicketSvg: React.FC<TicketSvgProps> = ({
  ticketId = 'NAF27-XHU6VQ',
  participantName = 'AHNAF',
  institution = 'Notre Dame College',
  venue = 'Notre Dame College, Dhaka',
  batch = 'HSC-27',
  maskedEmail = 'ah*****@gmail.com',
  accessTier = 'Day 1 & 2 · All Access',
  passLabel,
  eyebrowText = 'NAF GATE PASS · IX EDITION 2027',
  footerRight = 'UNIFIED OFFICIAL PASS',
  stubTitle = 'OFFICIAL ENTRY STUB',
  teamSubline,
  festivalDates = '26–27 MAR 2027',
  stubCallout = "23°43'N 90°25'E · VALID 26–27 MAR",
  issuedDate = '29 Dec 2026',
  totalPaid,
  segments = DEFAULT_SEGMENTS,
  qrValue,
  status = 'valid',
  day1Checked = false,
  day2Checked = false,
  onToggleDay,
  showVipRibbon = false,
  ndcLogoSrc = '/images/ndc-logo.png',
  ndobacLogoSrc = '/images/ndobac-logo.png',
  naf9ShieldSrc = '/images/naf9-shield.png',
  className,
  style,
}) => {
  const rawId = useId();
  const idPrefix = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  const visibleSegments = useMemo(() => segments.slice(0, 6), [segments]);
  const computedTotal = useMemo(
    () =>
      typeof totalPaid === 'number'
        ? totalPaid
        : segments.reduce((sum, seg) => sum + (Number.isFinite(seg.fee) ? seg.fee : 0), 0),
    [segments, totalPaid],
  );

  const crypto = useMemo(
    () =>
      computeTicketCrypto({
        ticketId,
        participantName,
        institution,
        batch,
        totalPaid: computedTotal,
        segments,
        festivalDates,
        qrValue,
      }),
    [ticketId, participantName, institution, batch, computedTotal, segments, festivalDates, qrValue],
  );

  const qrData = qrValue || `NDOBAC-NAF27|${ticketId}|${participantName}|${crypto.digest16}`;
  const qrMatrix = useMemo(() => buildQrMatrix(qrData), [qrData]);
  const barcodeBars = useMemo(() => buildBarcodeBars(`${ticketId}|${crypto.digest16}`, 114), [ticketId, crypto.digest16]);

  const guillochePaths = useMemo(
    () => buildGuillocheRibbonPaths(74, 104, 582, 304, crypto.phase),
    [crypto.phase],
  );
  const rosetteMain = useMemo(
    () => buildSpirographPath(488, 215, 58, 17, 36, 220, crypto.phase),
    [crypto.phase],
  );
  const rosetteMainInner = useMemo(
    () => buildSpirographPath(488, 215, 42, 13, 25, 180, -crypto.phase * 0.7),
    [crypto.phase],
  );
  const rosetteStub = useMemo(
    () => buildSpirographPath(780, 162, 72, 21, 44, 220, crypto.phase * 0.5),
    [crypto.phase],
  );

  const rowCount = Math.max(1, Math.ceil(visibleSegments.length / 2));
  const segCardH = rowCount === 1 ? 46 : rowCount === 2 ? 40 : 34;
  const segStartY = rowCount === 1 ? 275 : rowCount === 2 ? 273 : 271;
  const segGapY = rowCount === 1 ? 0 : rowCount === 2 ? 10 : 7;

  const instUpper = institution.toUpperCase().slice(0, 44);
  const instFontSize = fitFontSize(instUpper, 22, 16, 9.8);
  const statusMeta = STATUS_META[status];
  const formattedTotal = computedTotal.toLocaleString('en-US');

  const qrCardX = 704;
  const qrCardY = 97;
  const qrCardSize = 152;
  const qrInnerSize = 130;
  const qrOffset = (qrCardSize - qrInnerSize) / 2;
  const qrCell = qrInnerSize / qrMatrix.length;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 920 472"
      width="100%"
      role="img"
      aria-label={`9th National Adventure Festival 2027 Gate Pass — ${ticketId} — ${participantName}`}
      className={className}
      style={{ display: 'block', height: 'auto', userSelect: 'none', ...style }}
    >
      <defs>
        {/* Spine #05 crimson velvet gradient */}
        <linearGradient id={`${idPrefix}-spine05-velvet`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#5D1820" />
          <stop offset="45%" stopColor="#3B0F14" />
          <stop offset="100%" stopColor="#21070A" />
        </linearGradient>

        {/* Cotton parchment radial gradient */}
        <radialGradient id={`${idPrefix}-cotton`} cx="35%" cy="22%" r="85%">
          <stop offset="0%" stopColor="#FFFDF8" />
          <stop offset="100%" stopColor="#F2EAE0" />
        </radialGradient>

        {/* Right stub warm white gradient */}
        <linearGradient id={`${idPrefix}-stub-white`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FDFCF8" />
          <stop offset="100%" stopColor="#F7F3EB" />
        </linearGradient>

        {/* Brass hairline & diagonal sheen */}
        <linearGradient id={`${idPrefix}-brass-line`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#C1913B" />
          <stop offset="45%" stopColor="#F5DC9B" />
          <stop offset="100%" stopColor="#B88732" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-brass-sheen`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F5DC9B" stopOpacity="0.65" />
          <stop offset="50%" stopColor="#C1913B" stopOpacity="0" />
          <stop offset="100%" stopColor="#F5DC9B" stopOpacity="0.4" />
        </linearGradient>

        {/* Windowed security thread foil */}
        <linearGradient id={`${idPrefix}-thread-foil`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#B88321" />
          <stop offset="28%" stopColor="#F5DC9B" />
          <stop offset="52%" stopColor="#9EDACA" />
          <stop offset="76%" stopColor="#E6B84C" />
          <stop offset="100%" stopColor="#8F6111" />
        </linearGradient>

        {/* Shield emblem gradients */}
        <linearGradient id={`${idPrefix}-shield-sky`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#5C0B1E" />
          <stop offset="55%" stopColor="#3B0715" />
          <stop offset="100%" stopColor="#23040C" />
        </linearGradient>
        <linearGradient id={`${idPrefix}-shield-valley`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FBEED5" />
          <stop offset="55%" stopColor="#F7D6BA" />
          <stop offset="100%" stopColor="#EEAC87" />
        </linearGradient>

        {/* Holographic kinegram iridescent foil */}
        <linearGradient id={`${idPrefix}-kinegram`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#D7A134" />
          <stop offset="22%" stopColor="#F9DF9B" />
          <stop offset="44%" stopColor="#F2B8C6" />
          <stop offset="66%" stopColor="#89DEC9" />
          <stop offset="84%" stopColor="#A9C5F5" />
          <stop offset="100%" stopColor="#C78F28" />
        </linearGradient>

        {/* VIP Gold ribbon */}
        <linearGradient id={`${idPrefix}-vip-gold`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#B88321" />
          <stop offset="35%" stopColor="#F5DC9B" />
          <stop offset="65%" stopColor="#D7A134" />
          <stop offset="100%" stopColor="#9A6814" />
        </linearGradient>

        {/* Micro hatch patterns */}
        <pattern id={`${idPrefix}-np-hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <line x1="0" y1="0" x2="0" y2="5" stroke="#B88732" strokeWidth="0.55" />
        </pattern>
        <pattern id={`${idPrefix}-kine-grating`} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <line x1="0" y1="0" x2="0" y2="3" stroke="#FFFFFF" strokeWidth="0.7" />
        </pattern>
        <pattern id={`${idPrefix}-stamp-hatch`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="4" stroke={PALETTE.sealColor} strokeWidth="0.5" />
        </pattern>
        {/* Anti-copy diagonal micro-watermark lattice unique to this pass */}
        <pattern id={`${idPrefix}-ghost-wm`} width="142" height="62" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)">
          <text x="6" y="24" fill="#6B1E23" opacity="0.032" fontFamily={FONT_MONO} fontSize="6.4" fontWeight="700" letterSpacing="0.14em">
            {ticketId} · {crypto.shortCheck}
          </text>
          <text x="48" y="52" fill="#B88732" opacity="0.034" fontFamily={FONT_UI} fontSize="5.4" fontWeight="800" letterSpacing="0.2em">
            NDOBAC · AUTHENTIC
          </text>
        </pattern>

        {/* Paper grain turbulence filter */}
        <filter id={`${idPrefix}-grain`} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.88" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>

        {/* Die-cut silhouette clip + 21-hole perforation mask */}
        <clipPath id={`${idPrefix}-diecut`}>
          <path d={DIE_CUT_PATH} />
        </clipPath>
        <mask id={`${idPrefix}-perf-mask`}>
          <rect x="0" y="0" width="920" height="472" fill="#FFFFFF" />
          {PERF_HOLES.map((cy, i) => (
            <circle key={i} cx={656} cy={cy.toFixed(2)} r="4.1" fill="#000000" />
          ))}
        </mask>
      </defs>

      {/* Main clipped & perforated ticket body */}
      <g clipPath={`url(#${idPrefix}-diecut)`} mask={`url(#${idPrefix}-perf-mask)`}>
        {/* Cotton parchment main pass base (0..656) */}
        <rect x="0" y="0" width="656" height="472" fill={`url(#${idPrefix}-cotton)`} />

        {/* Warm white right boarding stub base (656..920) */}
        <rect x="656" y="0" width="264" height="472" fill={`url(#${idPrefix}-stub-white)`} />

        {/* Subtle stub spirograph watermark */}
        <path d={rosetteStub} fill="none" stroke={PALETTE.sealColor} strokeWidth="0.55" opacity="0.055" />

        {/* Repeating anti-copy / anti-screenshot watermark across main pass & stub */}
        <rect x="74" y="0" width="846" height="472" fill={`url(#${idPrefix}-ghost-wm)`} pointerEvents="none" />

        {/* ============================================================
            BACKGROUND SECURITY LAYERS (74..656)
           ============================================================ */}
        <g pointerEvents="none">
          {/* Topographic contour lines */}
          <g fill="none" stroke="#6B1E23" strokeWidth="0.55" opacity="0.065">
            <path d="M 74 150 Q 190 120 310 156 T 560 128 L 656 146" />
            <path d="M 74 188 Q 210 158 340 198 T 590 166 L 656 184" />
            <path d="M 74 232 Q 240 202 390 238 T 656 218" />
            <path d="M 74 290 Q 220 264 360 300 T 656 276" />
          </g>

          {/* 7-line guilloché security ribbon */}
          <g fill="none" stroke="#6B1E23" strokeWidth="0.55" opacity="0.068">
            {guillochePaths.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>

          {/* Banknote spirograph rosette behind seal & dossier */}
          <g fill="none" opacity="0.11">
            <path d={rosetteMain} stroke="#8B262D" strokeWidth="0.55" />
            <path d={rosetteMainInner} stroke="#C99A42" strokeWidth="0.5" />
            <circle cx="488" cy="215" r="74" stroke="#6B1E23" strokeWidth="0.45" strokeDasharray="3 3" />
          </g>

          {/* Layered mountain horizon */}
          <g opacity="0.08">
            <path
              d="M 74 472 L 74 416 L 146 378 L 214 422 L 296 368 L 368 418 L 444 374 L 518 424 L 588 382 L 656 420 L 656 472 Z"
              fill="#6B1E23"
            />
            <path
              d="M 74 472 L 74 438 L 166 398 L 244 436 L 332 392 L 418 438 L 502 396 L 578 434 L 656 404 L 656 472 Z"
              fill="#2C0F12"
            />
          </g>

          {/* 36 UV security paper fibers uniquely seeded by server HMAC */}
          <SecurityPaperFibers hash1={crypto.hash1} hash2={crypto.hash2} />

          {/* Micro-print anti-tamper inner border strips */}
          <text
            x="364"
            y="10.4"
            textAnchor="middle"
            fill="#6B1E23"
            opacity="0.48"
            fontFamily={FONT_MONO}
            fontSize="3.2"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            {`AUTH · ${ticketId} · KEY:${crypto.keyHex} · NOTRE DAME COLLEGE · IX NAF 2027 · ${crypto.shortCheck} · ANTI-COUNTERFEIT PASS`}
          </text>

          {/* Double security frame + corner diamonds + lathe fans */}
          <rect
            x="84"
            y="13"
            width="560"
            height="446"
            rx="10"
            fill="none"
            stroke={PALETTE.frameStroke}
            strokeWidth="0.95"
          />
          <rect
            x="88"
            y="17"
            width="552"
            height="438"
            rx="7"
            fill="none"
            stroke={PALETTE.frameStroke}
            strokeWidth="0.45"
            strokeDasharray="2 2"
          />
          <CornerDiamond cx={88} cy={17} />
          <CornerDiamond cx={640} cy={17} />
          <CornerDiamond cx={640} cy={455} />
          <CornerDiamond cx={88} cy={455} />
          <CornerMoireLatheFans x={84} y={13} w={560} h={446} />

          {/* Windowed metallic security thread */}
          <WindowedSecurityThread idPrefix={idPrefix} />
        </g>

        {/* ============================================================
            LEFT VERTICAL FOIL SPINE #05 (0..74)
           ============================================================ */}
        <g>
          <rect x="0" y="0" width="74" height="472" fill={`url(#${idPrefix}-spine05-velvet)`} />
          <rect x="0" y="0" width="74" height="472" fill={`url(#${idPrefix}-brass-sheen)`} opacity="0.16" />
          {/* Inner brass spine frame matching convex left corners and semicircular thumb notch */}
          <path
            d="M 34 10 L 68 10 L 68 462 L 34 462 A 24 24 0 0 1 10 438 L 10 266 A 30 30 0 0 0 10 206 L 10 34 A 24 24 0 0 1 34 10 Z"
            fill="none"
            stroke="rgba(243, 215, 155, 0.52)"
            strokeWidth="0.95"
          />
          {/* Subtle brass lip accent around the transparent die-cut left thumb notch */}
          <path
            d="M 0 212 A 24 24 0 0 1 0 260"
            fill="none"
            stroke="rgba(243, 215, 155, 0.48)"
            strokeWidth="1.2"
          />

          {/* Watermark center official IX NAF shield */}
          <NafShieldEmblem x={14} y={207} size={50} src={naf9ShieldSrc} opacity={0.14} />

          {/* Top official IX NAF Shield */}
          <NafShieldEmblem x={22} y={22} size={36} src={naf9ShieldSrc} />

          {/* Top ornamental diamond bar */}
          <g stroke="rgba(243, 215, 155, 0.65)" strokeWidth="0.75">
            <line x1="26" y1="72" x2="38" y2="72" />
            <line x1="46" y1="72" x2="58" y2="72" />
          </g>
          <CornerDiamond cx={42} cy={72} r={2.8} fill="#F3D79B" />

          {/* Rotated club micro-tracking */}
          <text
            x="45"
            y="236"
            textAnchor="middle"
            fill="#F3D79B"
            fontFamily={FONT_UI}
            fontSize="8.2"
            fontWeight="700"
            letterSpacing="0.26em"
            transform="rotate(-90 45 236)"
          >
            NDOBAC · EST. 1966 · DHAKA
          </text>

          {/* Bottom ornamental diamond bar */}
          <g stroke="rgba(243, 215, 155, 0.65)" strokeWidth="0.75">
            <line x1="26" y1="404" x2="38" y2="404" />
            <line x1="46" y1="404" x2="58" y2="404" />
          </g>
          <CornerDiamond cx={42} cy={404} r={2.8} fill="#F3D79B" />

          {/* Bottom Edition stamp */}
          <text
            x="42"
            y="433"
            textAnchor="middle"
            fill="#F3D79B"
            fontFamily={FONT_DISPLAY}
            fontSize="19.5"
            fontStyle="italic"
            fontWeight="800"
          >
            IX
          </text>
          <text
            x="42"
            y="449"
            textAnchor="middle"
            fill="rgba(243, 215, 155, 0.85)"
            fontFamily={FONT_UI}
            fontSize="5.5"
            fontWeight="700"
            letterSpacing="0.26em"
          >
            EDITION
          </text>

          {/* Brass vertical divider separating spine */}
          <line x1="74" y1="0" x2="74" y2="472" stroke={`url(#${idPrefix}-brass-line)`} strokeWidth="1.6" />
        </g>

        {/* ============================================================
            TOP MASTHEAD (92..632)
           ============================================================ */}
        <g>
          <image
            href={ndcLogoSrc}
            x="92"
            y="21"
            width="42"
            height="45"
            preserveAspectRatio="xMidYMid meet"
          />
          <image
            href={ndobacLogoSrc}
            x="582"
            y="21"
            width="46"
            height="46"
            preserveAspectRatio="xMidYMid meet"
          />
          <text
            x="142"
            y="33"
            fill={PALETTE.eyebrowColor}
            fontFamily={FONT_UI}
            fontSize="8.4"
            fontWeight="800"
            letterSpacing="0.2em"
          >
            {passLabel ? `${eyebrowText} · ${passLabel}` : eyebrowText}
          </text>
          <text
            x="142"
            y="55"
            fill={PALETTE.titleColor}
            fontFamily={FONT_DISPLAY}
            fontSize="20"
            fontWeight="800"
            letterSpacing="-0.015em"
          >
            9th National Adventure Festival
          </text>
          <text
            x="142"
            y="72"
            fill={PALETTE.goldText}
            fontFamily={FONT_DISPLAY}
            fontSize="9.8"
            fontStyle="italic"
            fontWeight="600"
            letterSpacing="0.01em"
          >
            Notre Dame Outward Bound Adventure Club
          </text>
        </g>

        {/* ============================================================
            INSTITUTION & VALIDITY STRIP (y=88..146)
           ============================================================ */}
        <g transform="translate(92, 88)">
          <rect
            width="540"
            height="58"
            rx="10"
            fill={PALETTE.panelBg}
            stroke={PALETTE.panelBorder}
            strokeWidth="0.9"
          />
          <rect
            x="3"
            y="3"
            width="534"
            height="52"
            rx="7.5"
            fill="none"
            stroke="rgba(107, 30, 35, 0.1)"
            strokeWidth="0.55"
          />

          {/* Left wide lane (325px) */}
          <text
            x="18"
            y="18"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="7.4"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            ORIGIN · BATCH
          </text>
          <text
            x="18"
            y="36"
            fill={PALETTE.valueColor}
            fontFamily={FONT_UI}
            fontSize={instFontSize}
            fontWeight="900"
            letterSpacing="0.015em"
          >
            {instUpper}
          </text>
          {/* Fine anti-edit guilloché overprint across institution text */}
          <path
            d="M 16 31 Q 92 27 170 32 T 340 31"
            fill="none"
            stroke="#F5DC9B"
            strokeWidth="0.48"
            opacity="0.58"
            pointerEvents="none"
          />
          <path
            d="M 16 34.2 Q 108 38 202 33 T 340 34.2"
            fill="none"
            stroke="#8B262D"
            strokeWidth="0.34"
            strokeDasharray="2 1.2"
            opacity="0.32"
            pointerEvents="none"
          />
          <text
            x="18"
            y="49"
            fill={PALETTE.goldText}
            fontFamily={FONT_MONO}
            fontSize="8.4"
            fontWeight="700"
            letterSpacing="0.08em"
          >
            {batch.toUpperCase()}
          </text>

          {/* Vertical hairline divider */}
          <line x1="358" y1="11" x2="358" y2="47" stroke={PALETTE.divider} strokeWidth="0.9" />

          {/* Right validity lane */}
          <text
            x="525"
            y="18"
            textAnchor="end"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="7.4"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            VALID DATES
          </text>
          <text
            x="525"
            y="36"
            textAnchor="end"
            fill={PALETTE.titleColor}
            fontFamily={FONT_UI}
            fontSize="14.2"
            fontWeight="900"
            letterSpacing="0.03em"
          >
            {festivalDates}
          </text>
          <text
            x="525"
            y="49"
            textAnchor="end"
            fill={PALETTE.goldText}
            fontFamily={FONT_UI}
            fontSize="7.4"
            fontWeight="800"
            letterSpacing="0.14em"
          >
            GATE ENTRY VALIDITY
          </text>
        </g>

        {/* ============================================================
            EXPLORER DOSSIER & SECURITY ZONE (y=160..244)
           ============================================================ */}
        <g>
          <text
            x="92"
            y="174"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="7.5"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            EXPLORER NAME
          </text>

          <HighSecurityNamePlate
            idPrefix={idPrefix}
            name={participantName}
            ticketId={ticketId}
            secCode={crypto.secCode}
            lockCode={crypto.lockCode}
            keyHex={crypto.keyHex}
            shortCheck={crypto.shortCheck}
            phase={crypto.phase}
          />

          <text
            x="92"
            y="228"
            fill={PALETTE.metaColor}
            fontFamily={FONT_UI}
            fontSize="9.2"
            fontWeight="500"
          >
            {teamSubline ? `Team: ${teamSubline}`.slice(0, 56) : `${venue} · ${maskedEmail}`}
          </text>

          {/* Vertical divider */}
          <line x1="354" y1="164" x2="354" y2="230" stroke={PALETTE.divider} strokeWidth="0.9" />

          {/* Pass serial & access tier */}
          <text
            x="368"
            y="174"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="7.4"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            PASS SERIAL
          </text>
          <text
            x="368"
            y="194"
            fill={PALETTE.goldText}
            fontFamily={FONT_MONO}
            fontSize="12.5"
            fontWeight="800"
            letterSpacing="0.06em"
          >
            {ticketId}
          </text>
          {/* Fine anti-tamper security curve over pass serial */}
          <path
            d="M 366 190.5 Q 402 186.5 438 190.5 T 496 190"
            fill="none"
            stroke="#F5DC9B"
            strokeWidth="0.52"
            opacity="0.62"
            pointerEvents="none"
          />

          <text
            x="368"
            y="212"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="7.4"
            fontWeight="700"
            letterSpacing="0.16em"
          >
            ACCESS TIER
          </text>
          <text
            x="368"
            y="227"
            fill={PALETTE.valueColor}
            fontFamily={FONT_UI}
            fontSize="10.2"
            fontWeight="800"
          >
            {accessTier}
          </text>

          {/* Octagonal iridescent kinegram seal */}
          <HolographicKinegramPatch
            idPrefix={idPrefix}
            cx={517}
            cy={196}
            size={34}
            shortCheck={crypto.shortCheck}
          />

          {/* Official high-security notary stamp */}
          <FormalSecurityStamp
            idPrefix={idPrefix}
            cx={588}
            cy={196}
            radius={38}
            secCode={crypto.secCode}
            keyHex={crypto.keyHex}
          />

          {/* Dossier bottom rule */}
          <line x1="92" y1="244" x2="632" y2="244" stroke={PALETTE.divider} strokeWidth="0.85" />
        </g>

        {/* ============================================================
            REGISTERED SEGMENTS GRID (y=261..395)
           ============================================================ */}
        <g>
          <text
            x="92"
            y="262"
            fill={PALETTE.eyebrowColor}
            fontFamily={FONT_UI}
            fontSize="7.8"
            fontWeight="800"
            letterSpacing="0.16em"
          >
            REGISTERED SEGMENTS ({segments.length})
          </text>
          <text
            x="632"
            y="262"
            textAnchor="end"
            fill={PALETTE.totalColor}
            fontFamily={FONT_MONO}
            fontSize="8.8"
            fontWeight="800"
            letterSpacing="0.06em"
          >
            FEE PAID: TK {formattedTotal}
          </text>

          {visibleSegments.map((seg, i) => {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const sx = 92 + col * 276;
            const sy = segStartY + row * (segCardH + segGapY);
            const metaLine = [seg.category, seg.code, `TK ${seg.fee.toLocaleString('en-US')}`]
              .filter(Boolean)
              .join(' · ');
            const titleY = segCardH >= 44 ? 20 : segCardH >= 39 ? 17 : 15;
            const metaY = segCardH >= 44 ? 34 : segCardH >= 39 ? 30 : 26.5;

            return (
              <g key={seg.id ?? `${seg.name}-${i}`} transform={`translate(${sx}, ${sy})`}>
                <rect
                  width="264"
                  height={segCardH}
                  rx="6"
                  fill={PALETTE.segmentBg}
                  stroke={PALETTE.segmentBorder}
                  strokeWidth="0.85"
                />
                <rect x="0" y="0" width="2.6" height={segCardH} rx="1.3" fill={PALETTE.sealAccent} />
                <text
                  x="13"
                  y={titleY}
                  fill={PALETTE.segmentTitle}
                  fontFamily={FONT_UI}
                  fontSize="10.4"
                  fontWeight="800"
                >
                  {seg.name}
                </text>
                <text
                  x="13"
                  y={metaY}
                  fill={PALETTE.segmentMeta}
                  fontFamily={FONT_MONO}
                  fontSize="7.4"
                  fontWeight="600"
                  letterSpacing="0.03em"
                >
                  {metaLine}
                </text>
              </g>
            );
          })}
        </g>

        {/* ============================================================
            UNIFORM NOTICE PLAQUE (y=402..440)
           ============================================================ */}
        <g transform="translate(92, 402)">
          <rect
            width="540"
            height="38"
            rx="7"
            fill={PALETTE.panelBg}
            stroke={PALETTE.panelBorder}
            strokeWidth="0.8"
          />
          <rect x="5.5" y="7.5" width="2.4" height="23" rx="1.2" fill={PALETTE.sealAccent} />
          <text
            x="16"
            y="16.5"
            fill={PALETTE.titleColor}
            fontFamily={FONT_UI}
            fontSize="8.3"
            fontWeight="700"
          >
            College uniform is NOT required for festival entry. Present pass &amp;
          </text>
          <text
            x="16"
            y="28.5"
            fill={PALETTE.metaColor}
            fontFamily={FONT_UI}
            fontSize="8.1"
            fontWeight="600"
          >
            valid institutional ID at the NDC Main Gate.
          </text>
          <line x1="406" y1="6.5" x2="406" y2="31.5" stroke={PALETTE.divider} strokeWidth="0.85" />
          <rect x="415" y="6.5" width="116" height="13.5" rx="3.5" fill="#6B1E23" />
          <text
            x="473"
            y="15.8"
            textAnchor="middle"
            fill="#FFFDF8"
            fontFamily={FONT_UI}
            fontSize="6.7"
            fontWeight="800"
            letterSpacing="0.08em"
          >
            UNIFORM NOT REQUIRED
          </text>
          <text
            x="473"
            y="30.2"
            textAnchor="middle"
            fill={PALETTE.eyebrowColor}
            fontFamily={FONT_UI}
            fontSize="7"
            fontWeight="800"
            letterSpacing="0.1em"
          >
            {footerRight}
          </text>
        </g>

        {/* Bottom micro-print checksum line */}
        <text
          x="362"
          y="451"
          textAnchor="middle"
          fill={PALETTE.metaColor}
          opacity="0.62"
          fontFamily={FONT_MONO}
          fontSize="4.6"
          fontWeight="600"
          letterSpacing="0.14em"
        >
          AUTHENTICATED PASS · NOTRE DAME OUTWARD BOUND ADVENTURE CLUB · {ticketId} · SIG:{crypto.digest16}
        </text>

        {/* Perforation dashed seam + see-through registration marks */}
        <line
          x1="656"
          y1="14"
          x2="656"
          y2="458"
          stroke={PALETTE.perfStroke}
          strokeWidth="0.9"
          strokeDasharray="3 3"
          opacity="0.7"
        />
        <SeeThroughRegistrationMark cx={656} cy={42} r={6.2} />
        <SeeThroughRegistrationMark cx={656} cy={430} r={6.2} />

        {/* ============================================================
            RIGHT BOARDING STUB (656..920, center x=780)
           ============================================================ */}
        <g>
          <text
            x="780"
            y="44"
            textAnchor="middle"
            fill={PALETTE.titleColor}
            fontFamily={FONT_UI}
            fontSize="8.6"
            fontWeight="900"
            letterSpacing="0.18em"
          >
            {stubTitle}
          </text>

          {/* Status badge */}
          <rect
            x="716"
            y="57"
            width="128"
            height="22"
            rx="5"
            fill={statusMeta.bg}
            stroke={statusMeta.border}
            strokeWidth="0.8"
          />
          <text
            x="780"
            y="71.2"
            textAnchor="middle"
            fill={statusMeta.fg}
            fontFamily={FONT_UI}
            fontSize="8.2"
            fontWeight="800"
            letterSpacing="0.15em"
          >
            {statusMeta.label}
          </text>

          {/* QR Viewfinder corner brackets */}
          <g stroke="#6B1E23" strokeWidth="1.9" fill="none" strokeLinecap="square">
            <path d="M 695 106 L 695 89 L 712 89" />
            <path d="M 848 89 L 865 89 L 865 106" />
            <path d="M 865 240 L 865 257 L 848 257" />
            <path d="M 712 257 L 695 257 L 695 240" />
          </g>

          {/* White QR Card with crisp vector QR matrix */}
          <rect
            x={qrCardX}
            y={qrCardY}
            width={qrCardSize}
            height={qrCardSize}
            rx="11"
            fill="#FFFFFF"
            stroke="rgba(44, 15, 18, 0.14)"
            strokeWidth="0.9"
          />
          <g transform={`translate(${qrCardX + qrOffset}, ${qrCardY + qrOffset})`}>
            {qrMatrix.map((row, r) =>
              row.map((dark, c) =>
                dark ? (
                  <rect
                    key={`${r}-${c}`}
                    x={(c * qrCell).toFixed(2)}
                    y={(r * qrCell).toFixed(2)}
                    width={(qrCell + 0.08).toFixed(2)}
                    height={(qrCell + 0.08).toFixed(2)}
                    fill="#0D0809"
                  />
                ) : null,
              ),
            )}
          </g>

          {/* Stub serial & coordinate callout */}
          <text
            x="780"
            y="274"
            textAnchor="middle"
            fill={PALETTE.titleColor}
            fontFamily={FONT_MONO}
            fontSize="11.4"
            fontWeight="800"
            letterSpacing="0.08em"
          >
            {ticketId}
          </text>
          <text
            x="780"
            y="291"
            textAnchor="middle"
            fill={PALETTE.goldText}
            fontFamily={FONT_MONO}
            fontSize="6.7"
            fontWeight="700"
            letterSpacing="0.1em"
          >
            {stubCallout}
          </text>

          {/* Interactive DAY 1 & DAY 2 checkboxes */}
          {([1, 2] as const).map((day) => {
            const bx = day === 1 ? 711 : 791;
            const by = 313;
            const checked = day === 1 ? day1Checked : day2Checked;
            return (
              <g
                key={day}
                transform={`translate(${bx}, ${by})`}
                onClick={onToggleDay ? () => onToggleDay(day) : undefined}
                style={onToggleDay ? { cursor: 'pointer' } : undefined}
                role={onToggleDay ? 'checkbox' : undefined}
                aria-checked={onToggleDay ? checked : undefined}
                aria-label={`Day ${day} gate check-in`}
              >
                <rect
                  x="0"
                  y="0"
                  width="13"
                  height="13"
                  rx="2.6"
                  fill={checked ? '#0E6B40' : '#FFFFFF'}
                  stroke={checked ? '#0A5231' : PALETTE.titleColor}
                  strokeWidth="1.2"
                />
                {checked && (
                  <path
                    d="M 2.8 6.8 L 5.6 9.6 L 10.2 3.8"
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                <text
                  x="19"
                  y="10"
                  fill={PALETTE.titleColor}
                  fontFamily={FONT_UI}
                  fontSize="8.4"
                  fontWeight="800"
                  letterSpacing="0.1em"
                >
                  DAY {day}
                </text>
              </g>
            );
          })}

          {/* Vertical security barcode + 10x10 DataMatrix */}
          <g transform="translate(706, 347)">
            {barcodeBars.map((bar, i) => (
              <rect
                key={i}
                x={bar.x}
                y={0}
                width={bar.w}
                height={24}
                fill={PALETTE.barcodeColor}
              />
            ))}
          </g>
          <CryptographicDataMatrix x={829} y={345} size={26} matrix={crypto.matrix} />

          {/* Stub venue, issued date & signature checksum */}
          <text
            x="780"
            y="393"
            textAnchor="middle"
            fill={PALETTE.metaColor}
            fontFamily={FONT_UI}
            fontSize="7.6"
            fontWeight="600"
          >
            {venue}
          </text>
          <text
            x="780"
            y="409"
            textAnchor="middle"
            fill={PALETTE.labelColor}
            fontFamily={FONT_UI}
            fontSize="6.9"
            fontWeight="600"
          >
            Issued: {issuedDate}
          </text>
          <text
            x="780"
            y="424"
            textAnchor="middle"
            fill={PALETTE.goldText}
            fontFamily={FONT_MONO}
            fontSize="5.4"
            fontWeight="700"
            letterSpacing="0.08em"
          >
            SIG:{crypto.digest16}
          </text>

          {/* Rotated right edge rail micro-text split cleanly above & below the side thumb notch */}
          <text
            x="898"
            y="126"
            textAnchor="middle"
            fill={PALETTE.metaColor}
            opacity="0.72"
            fontFamily={FONT_MONO}
            fontSize="6"
            fontWeight="700"
            letterSpacing="0.18em"
            transform="rotate(90 898 126)"
          >
            {ticketId} · KEY:{crypto.keyHex}
          </text>
          <text
            x="898"
            y="346"
            textAnchor="middle"
            fill={PALETTE.metaColor}
            opacity="0.72"
            fontFamily={FONT_MONO}
            fontSize="6"
            fontWeight="700"
            letterSpacing="0.18em"
            transform="rotate(90 898 346)"
          >
            ADMIT ONE · AUTH:{crypto.shortCheck}
          </text>
          {/* Subtle hairline lip around transparent right die-cut thumb notch */}
          <path
            d="M 920 212 A 24 24 0 0 0 920 260"
            fill="none"
            stroke="rgba(44, 15, 18, 0.2)"
            strokeWidth="1.1"
          />
        </g>

        {/* Subtle paper grain texture overlay */}
        <rect
          x="0"
          y="0"
          width="920"
          height="472"
          filter={`url(#${idPrefix}-grain)`}
          opacity="0.038"
          style={{ mixBlendMode: 'multiply' }}
          pointerEvents="none"
        />

        {/* Optional VIP Gold corner ribbon & inset border */}
        {showVipRibbon && <VipGoldRibbonOverlay idPrefix={idPrefix} />}
      </g>

      {/* Outer die-cut hairline border matching exact silhouette + mask */}
      <path
        d={DIE_CUT_PATH}
        fill="none"
        stroke="rgba(44, 15, 18, 0.24)"
        strokeWidth="1.05"
        pointerEvents="none"
      />
    </svg>
  );
};

export default TicketSvg;
