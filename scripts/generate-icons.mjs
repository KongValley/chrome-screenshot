import { deflateSync } from 'zlib';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const iconsDir = resolve(__dirname, '../public/icons');
mkdirSync(iconsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  const dstA = buf[idx + 3] / 255;
  const outA = alpha + dstA * inv;
  if (outA <= 0) return;
  buf[idx] = Math.round((r * alpha + buf[idx] * dstA * inv) / outA);
  buf[idx + 1] = Math.round((g * alpha + buf[idx + 1] * dstA * inv) / outA);
  buf[idx + 2] = Math.round((b * alpha + buf[idx + 2] * dstA * inv) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const bgRadius = size * 0.24;
  const bgHalf = size * 0.46;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cx = x + 0.5 - half;
      const cy = y + 0.5 - half;
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Rounded square gradient background (#4F46E5 -> #0EA5E9)
      const dBg = sdRoundedBox(cx, cy, bgHalf, bgHalf, bgRadius);
      if (dBg < 1) {
        const aa = Math.max(0, Math.min(1, 0.5 - dBg));
        const t = (nx * 0.6 + ny * 0.4);
        const r = Math.round(79 * (1 - t) + 14 * t);
        const g = Math.round(70 * (1 - t) + 165 * t);
        const b = Math.round(229 * (1 - t) + 233 * t);
        blendPixel(rgba, idx, r, g, b, aa);
      }

      // White camera/crop viewfinder frame
      const frameHalfX = size * 0.27;
      const frameHalfY = size * 0.22;
      const frameThickness = Math.max(1.2, size * 0.065);
      const dFrameOuter = sdRoundedBox(cx, cy, frameHalfX, frameHalfY, size * 0.06);
      const dFrameInner = sdRoundedBox(cx, cy, frameHalfX - frameThickness, frameHalfY - frameThickness, size * 0.03);
      const dFrame = Math.max(dFrameOuter, -dFrameInner);
      if (dFrame < 1) {
        const aa = Math.max(0, Math.min(1, 0.5 - dFrame));
        blendPixel(rgba, idx, 255, 255, 255, aa * 0.96);
      }

      // Inner lens / record circle (coral red #F43F5E)
      const dDot = Math.hypot(cx, cy) - size * 0.095;
      if (dDot < 1) {
        const aa = Math.max(0, Math.min(1, 0.5 - dDot));
        blendPixel(rgba, idx, 244, 63, 94, aa);
      }

      // Small white highlight on record dot
      const dSpec = Math.hypot(cx + size * 0.03, cy + size * 0.03) - size * 0.025;
      if (dSpec < 1 && size >= 32) {
        const aa = Math.max(0, Math.min(1, 0.5 - dSpec));
        blendPixel(rgba, idx, 255, 255, 255, aa * 0.7);
      }
    }
  }
  return encodePNG(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  writeFileSync(resolve(iconsDir, `icon${size}.png`), png);
  console.log(`Generated public/icons/icon${size}.png (${png.length} bytes)`);
}
