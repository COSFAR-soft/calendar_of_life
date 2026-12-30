'use strict';

/**
 * Генератор иконки приложения без внешних зависимостей.
 * Результат: build/icon.ico (16, 24, 32, 48, 64, 128, 256 — PNG внутри ICO)
 * и build/icon.png (256×256).
 *
 * Алгоритм: рисуем «мастер» 1024×1024 (RGBA, сглаживание через SDF скруглённых
 * прямоугольников), затем уменьшаем усреднением по площади и упаковываем PNG
 * через встроенный zlib.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'build');
const MASTER_SIZE = 1024;
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// ---------------------------------------------------------------------------
// Рисование
// ---------------------------------------------------------------------------

function createCanvas(size) {
  return { size, data: new Uint8ClampedArray(size * size * 4) };
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function blendPixel(canvas, x, y, r, g, b, alpha) {
  if (alpha <= 0 || x < 0 || y < 0 || x >= canvas.size || y >= canvas.size) return;
  const data = canvas.data;
  const i = (y * canvas.size + x) * 4;
  const dstA = data[i + 3] / 255;
  const outA = alpha + dstA * (1 - alpha);
  if (outA <= 0) return;
  data[i] = Math.round((r * alpha + data[i] * dstA * (1 - alpha)) / outA);
  data[i + 1] = Math.round((g * alpha + data[i + 1] * dstA * (1 - alpha)) / outA);
  data[i + 2] = Math.round((b * alpha + data[i + 2] * dstA * (1 - alpha)) / outA);
  data[i + 3] = Math.round(outA * 255);
}

/** Заливка скруглённого прямоугольника со сглаживанием (SDF + 1px softening). */
function fillRoundRect(canvas, x, y, width, height, radius, hex) {
  const [r, g, b] = hexToRgb(hex);
  const x0 = Math.max(0, Math.floor(x) - 1);
  const y0 = Math.max(0, Math.floor(y) - 1);
  const x1 = Math.min(canvas.size, Math.ceil(x + width) + 1);
  const y1 = Math.min(canvas.size, Math.ceil(y + height) + 1);

  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const cx = px + 0.5;
      const cy = py + 0.5;
      const dx = Math.max(x + radius - cx, 0, cx - (x + width - radius));
      const dy = Math.max(y + radius - cy, 0, cy - (y + height - radius));
      const distance = Math.sqrt(dx * dx + dy * dy);
      const coverage = Math.min(1, Math.max(0, radius - distance + 0.5));
      if (coverage > 0) blendPixel(canvas, px, py, r, g, b, coverage);
    }
  }
}

/** Рисует мастер-иконку: тёмный скруглённый квадрат с сеткой «недель». */
function drawMaster() {
  const canvas = createCanvas(MASTER_SIZE);
  const scale = MASTER_SIZE / 256;

  fillRoundRect(canvas, 0, 0, MASTER_SIZE, MASTER_SIZE, 48 * scale, '#1e293b');

  const cols = 6;
  const rows = 5;
  const cell = 24 * scale;
  const gap = 8 * scale;
  const gridWidth = cols * cell + (cols - 1) * gap;
  const gridHeight = rows * cell + (rows - 1) * gap;
  const left = (MASTER_SIZE - gridWidth) / 2;
  const top = (MASTER_SIZE - gridHeight) / 2;

  const sky = '#0ea5e9';
  const skyLight = '#38bdf8';
  const amber = '#f59e0b';
  const emerald = '#10b981';
  const current = '#ef4444';
  const future = '#334155';

  const palette = [
    [sky, skyLight, sky, skyLight, sky, skyLight],
    [skyLight, sky, sky, skyLight, sky, sky],
    [sky, amber, skyLight, sky, emerald, skyLight],
    [current, future, future, future, future, future],
    [future, future, future, future, future, future]
  ];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = left + col * (cell + gap);
      const y = top + row * (cell + gap);
      fillRoundRect(canvas, x, y, cell, cell, 6 * scale, palette[row][col]);
    }
  }

  return canvas;
}

/** Уменьшение усреднением по площади (с учётом альфы). */
function downsample(master, targetSize) {
  const ratio = master.size / targetSize;
  const out = createCanvas(targetSize);

  for (let y = 0; y < targetSize; y += 1) {
    const sy0 = Math.floor(y * ratio);
    const sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * ratio));
    for (let x = 0; x < targetSize; x += 1) {
      const sx0 = Math.floor(x * ratio);
      const sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * ratio));

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const i = (sy * master.size + sx) * 4;
          const alpha = master.data[i + 3] / 255;
          r += master.data[i] * alpha;
          g += master.data[i + 1] * alpha;
          b += master.data[i + 2] * alpha;
          a += alpha;
          count += 1;
        }
      }

      const oi = (y * targetSize + x) * 4;
      if (a > 0) {
        out.data[oi] = Math.round(r / a);
        out.data[oi + 1] = Math.round(g / a);
        out.data[oi + 2] = Math.round(b / a);
      }
      out.data[oi + 3] = Math.round((a / count) * 255);
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// PNG / ICO
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(canvas) {
  const { size, data } = canvas;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);

  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0; // фильтр None
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // глубина цвета
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;

  images.forEach((image) => {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.png.length;
  });

  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const master = drawMaster();
  const images = ICO_SIZES.map((size) => ({ size, png: encodePng(downsample(master, size)) }));

  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildIco(images));
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), images[images.length - 1].png);

  console.log(`[icon] build/icon.ico (${ICO_SIZES.join(', ')} px) и build/icon.png созданы`);
}

main();
