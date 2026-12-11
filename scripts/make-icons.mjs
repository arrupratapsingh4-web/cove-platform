/**
 * Renders Cove's app icons to PNG with plain Node (no image libraries).
 * Run: bun scripts/make-icons.mjs
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      const at = row + 1 + x * 4;
      raw[at] = r;
      raw[at + 1] = g;
      raw[at + 2] = b;
      raw[at + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * clamp01(t)));

const BG_TOP = [24, 27, 38];
const BG_BOTTOM = [10, 11, 15];
const RING_START = [139, 124, 255];
const RING_END = [79, 227, 193];

function render(size, { rounded, ringScale }) {
  const center = size / 2;
  const radius = size * 0.235 * ringScale;
  const half = size * 0.048 * ringScale;
  const corner = rounded ? size * 0.22 : 0;
  const aa = Math.max(1, size / 256);

  const inside = (x, y) => {
    if (!rounded) return 1;
    const hx = size / 2 - corner;
    const hy = size / 2 - corner;
    const dx = Math.max(Math.abs(x - center) - hx, 0);
    const dy = Math.max(Math.abs(y - center) - hy, 0);
    return clamp01(0.5 - (Math.hypot(dx, dy) - corner) / aa);
  };

  return encodePng(size, (x, y) => {
    const alpha = inside(x, y);
    const bgT = y / size;
    let color = mix(BG_TOP, BG_BOTTOM, bgT);

    const dist = Math.hypot(x - center, y - center);
    const ring = clamp01(0.5 - (Math.abs(dist - radius) - half) / aa);
    if (ring > 0) {
      const t = clamp01((y - (center - radius)) / (2 * radius));
      const ringColor = mix(RING_START, RING_END, t);
      color = mix(color, ringColor, ring);
    }

    return [...color, Math.round(alpha * 255)];
  });
}

mkdirSync(OUT, { recursive: true });

const targets = [
  ["icon-192.png", 192, { rounded: true, ringScale: 1 }],
  ["icon-512.png", 512, { rounded: true, ringScale: 1 }],
  ["icon-maskable-512.png", 512, { rounded: false, ringScale: 0.82 }],
  ["apple-touch-icon.png", 180, { rounded: false, ringScale: 0.92 }],
];

for (const [name, size, options] of targets) {
  writeFileSync(join(OUT, name), render(size, options));
  console.log(`wrote public/${name} (${size}x${size})`);
}
