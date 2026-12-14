'use strict';
// ⚡ v13.264 (п.12): эмблема «Связан рукопашной» (images/status/melee_locked.png)
//    не должна иметь белый фон — как и остальные значки статусов, фон прозрачный.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { ROOT } = require('./extract');

function readPng(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.toString('ascii', 1, 4), 'PNG', `${path.basename(file)}: не PNG`);
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  assert.equal(bitDepth, 8, `${path.basename(file)}: bitDepth ${bitDepth}`);
  assert.ok(colorType === 6 || colorType === 2, `${path.basename(file)}: colorType ${colorType}`);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = (x >= bpp && y > 0) ? out[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) v = (v + paeth(a, b, c)) & 255;
      out[y * stride + x] = v;
    }
  }
  const alpha = (x, y) => (colorType === 6 ? out[y * stride + x * 4 + 3] : 255);
  const px = (x, y) => Array.from(out.subarray(y * stride + x * bpp, y * stride + x * bpp + bpp));
  return { width, height, alpha, px };
}

const file = path.join(ROOT, 'images', 'status', 'melee_locked.png');
const img = readPng(file);
// Угол — фон: должен быть прозрачным (раньше был белым #fefefe).
assert.equal(img.alpha(0, 0), 0, 'угол значка прозрачен (без белого фона)');
assert.equal(img.alpha(img.width - 1, 0), 0, 'правый верхний угол прозрачен');
assert.equal(img.alpha(0, img.height - 1), 0, 'левый нижний угол прозрачен');
// Центр — клинки: непрозрачный рисунок сохранён.
const cx = img.width >> 1, cy = img.height >> 1;
assert.equal(img.alpha(cx, cy), 255, 'центр (клинки) непрозрачен');
// Белая заливка фона не «протекла» внутрь: основная масса пикселей прозрачна,
// но и сам рисунок занимает заметную часть (не стёрт целиком).
let transparent = 0, opaque = 0;
for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const a = img.alpha(x, y);
    if (a === 0) transparent++; else if (a === 255) opaque++;
}
assert.ok(transparent > img.width * img.height * 0.5, `фон прозрачен: ${transparent}`);
assert.ok(opaque > 500, `рисунок сохранён: ${opaque} непрозрачных`);
console.log(`regression v13.264 status icons (п.12): OK (melee_locked ${img.width}x${img.height}, transparent ${transparent}, opaque ${opaque})`);
