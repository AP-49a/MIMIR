import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const iconsDir = join(root, "src-tauri", "icons");

mkdirSync(iconsDir, { recursive: true });

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, checksum]);
}

function png(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function inPoly(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i][0], yi = points[i][1];
    const xj = points[j][0], yj = points[j][1];
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  const c2 = vx * vx + vy * vy;
  const t = Math.max(0, Math.min(1, c1 / c2));
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return Math.hypot(dx, dy);
}

function roundedRectMask(x, y, size, radius) {
  const cx = Math.max(radius, Math.min(size - radius, x));
  const cy = Math.max(radius, Math.min(size - radius, y));
  return Math.hypot(x - cx, y - cy) <= radius;
}

function iconPixels(size) {
  const scale = 4;
  const data = Buffer.alloc(size * size * 4);
  const shield = [
    [0.5, 0.14],
    [0.77, 0.25],
    [0.72, 0.63],
    [0.5, 0.84],
    [0.28, 0.63],
    [0.23, 0.25]
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const px = (x + (sx + 0.5) / scale) / size;
          const py = (y + (sy + 0.5) / scale) / size;
          if (!roundedRectMask(px, py, 1, 0.18)) continue;

          const bgT = Math.max(0, Math.min(1, (px + py) / 1.45));
          let sr = mix(10, 21, bgT);
          let sg = mix(13, 25, bgT);
          let sb = mix(21, 39, bgT);
          let sa = 255;

          const glow = Math.max(0, 1 - Math.hypot(px - 0.68, py - 0.28) / 0.6);
          sr = mix(sr, 70, glow * 0.28);
          sg = mix(sg, 82, glow * 0.25);
          sb = mix(sb, 145, glow * 0.45);

          const points = shield.map(([sx2, sy2]) => [sx2 * size, sy2 * size]);
          const insideShield = inPoly(px * size, py * size, points);
          const edge = Math.min(...points.map((p, i) => {
            const q = points[(i + 1) % points.length];
            return distToSegment(px * size, py * size, p[0], p[1], q[0], q[1]) / size;
          }));

          if (insideShield) {
            const t = Math.max(0, Math.min(1, (py - 0.14) / 0.7));
            sr = mix(124, 80, t);
            sg = mix(140, 98, t);
            sb = mix(255, 210, t);
          } else if (edge < 0.018) {
            sr = 145; sg = 154; sb = 255;
          }

          const mLines = [
            [0.36, 0.62, 0.36, 0.40],
            [0.36, 0.40, 0.50, 0.56],
            [0.50, 0.56, 0.64, 0.40],
            [0.64, 0.40, 0.64, 0.62]
          ];
          const mHit = mLines.some(([ax, ay, bx, by]) => distToSegment(px, py, ax, ay, bx, by) < 0.026);
          if (mHit) {
            sr = 246; sg = 248; sb = 255;
          }

          r += sr; g += sg; b += sb; a += sa;
        }
      }
      const samples = scale * scale;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(r / samples);
      data[idx + 1] = Math.round(g / samples);
      data[idx + 2] = Math.round(b / samples);
      data[idx + 3] = Math.round(a / samples);
    }
  }
  return data;
}

function writePng(name, size) {
  const file = png(size, size, iconPixels(size));
  writeFileSync(join(iconsDir, name), file);
  return file;
}

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoPngs = icoSizes.map((size) => png(size, size, iconPixels(size)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icoSizes.length, 4);

let offset = 6 + icoSizes.length * 16;
const entries = icoSizes.map((size, index) => {
  const image = icoPngs[index];
  const entry = Buffer.alloc(16);
  entry[0] = size === 256 ? 0 : size;
  entry[1] = size === 256 ? 0 : size;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(image.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += image.length;
  return entry;
});

writePng("32x32.png", 32);
writePng("128x128.png", 128);
writePng("128x128@2x.png", 256);
writePng("icon.png", 512);
writePng("Square30x30Logo.png", 30);
writePng("Square44x44Logo.png", 44);
writePng("Square71x71Logo.png", 71);
writePng("Square89x89Logo.png", 89);
writePng("Square107x107Logo.png", 107);
writePng("Square142x142Logo.png", 142);
writePng("Square150x150Logo.png", 150);
writePng("Square284x284Logo.png", 284);
writePng("Square310x310Logo.png", 310);
writePng("StoreLogo.png", 50);
writeFileSync(join(iconsDir, "icon.ico"), Buffer.concat([header, ...entries, ...icoPngs]));

