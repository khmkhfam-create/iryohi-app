// アプリのアイコン（PNG）を生成する。外部の画像やライブラリは使わない。
// 使い方: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
mkdirSync(outDir, { recursive: true });

const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const TEAL = hex('#0b6e69');
const WHITE = hex('#ffffff');
const LINE = hex('#9cc9c6');

/** 角丸の長方形の符号付き距離（単位は 0〜1 の座標） */
function roundRectSdf(px, py, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const qx = Math.abs(px - cx) - ((x1 - x0) / 2 - r);
  const qy = Math.abs(py - cy) - ((y1 - y0) / 2 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function render(size, { maskable }) {
  const px = new Float64Array(size * size * 4); // RGBA（0〜1）
  const paint = (sdf, color) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x + 0.5) / size;
        const v = (y + 0.5) / size;
        const d = sdf(u, v) * size; // ピクセル単位
        const a = Math.min(1, Math.max(0, 0.5 - d));
        if (a <= 0) continue;
        const i = (y * size + x) * 4;
        for (let c = 0; c < 3; c++) px[i + c] = (color[c] / 255) * a + px[i + c] * (1 - a);
        px[i + 3] = a + px[i + 3] * (1 - a);
      }
    }
  };
  // maskable は安全領域（中央 80%）に収めるため縮小する
  const s = maskable ? 0.8 : 1;
  const t = (k) => 0.5 + (k - 0.5) * s;
  const rr = (x0, y0, x1, y1, r) => (u, v) => roundRectSdf(u, v, t(x0), t(y0), t(x1), t(y1), r * s);

  if (maskable) paint(() => -1, TEAL);
  else paint((u, v) => roundRectSdf(u, v, 0, 0, 1, 1, 0.22), TEAL);
  paint(rr(0.28, 0.17, 0.72, 0.83, 0.05), WHITE); // 領収書
  paint(rr(0.46, 0.27, 0.54, 0.51, 0.012), TEAL); // 十字（縦）
  paint(rr(0.38, 0.35, 0.62, 0.43, 0.012), TEAL); // 十字（横）
  for (const y of [0.6, 0.67, 0.74]) paint(rr(0.36, y, 0.64, y + 0.03, 0.012), LINE); // 行

  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // フィルタなし
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const a = px[i + 3];
      for (let c = 0; c < 3; c++) raw[o + c] = a > 0 ? Math.round((px[i + c] / a) * 255) : 0;
      raw[o + 3] = Math.round(a * 255);
    }
  }
  return encodePng(size, size, raw);
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, hgt, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(hgt, 4);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const targets = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true], // iOS は角を自動で丸めるので全面塗り
];
for (const [name, size, maskable] of targets) {
  writeFileSync(join(outDir, name), render(size, { maskable }));
  console.log(`icons/${name}`);
}
