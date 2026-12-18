// Waves a flat page the way crumpled paper does, then checks the lines come back straight.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import cvp from '@techstark/opencv-js';
import { straightenLines } from '../src/scan.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const cv = await cvp;
const load = async (f) => { const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: new Uint8ClampedArray(data), width: info.width, height: info.height }; };
const toGray = (img) => { const g = new Float32Array(img.width * img.height); for (let i = 0; i < g.length; i++) g[i] = img.data[i * 4]; return g; };
const save = (img, f) => sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } }).png().toFile(f);
// straightness score: how sharp the row-ink profile is (straight lines -> tall, narrow peaks)
const sharpness = (img) => { const { width: W, height: H } = img; const g = toGray(img); const p = new Float64Array(H); for (let y = 0; y < H; y++) { let a = 0; for (let x = 0; x < W; x++) a += 255 - g[y * W + x]; p[y] = a / W; } let m = 0; for (let y = 0; y < H; y++) m += p[y]; m /= H; let v = 0; for (let y = 0; y < H; y++) v += (p[y] - m) ** 2; return v / H; };
const mad = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

let failed = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failed++; };
const out = path.join(here, 'out');
for (const name of ['sample1', 'sample2']) {
  const flat = await load(path.join(out, `${name}_color.png`));
  // clean page must be left alone
  const clean = straightenLines(cv, flat);
  check(clean.shift === 0, `${name}: straight page left untouched (largest correction ${clean.shift.toFixed(1)}px)`);
  // wavy version: lines drift up and down by up to 9px, different at the left and right of the page
  const { width: W, height: H } = flat;
  const src = cv.matFromImageData(flat), dst = new cv.Mat();
  const mx = new cv.Mat(H, W, cv.CV_32F), my = new cv.Mat(H, W, cv.CV_32F);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { mx.data32F[y * W + x] = x; my.data32F[y * W + x] = y + 9 * Math.sin((x / W) * 5.2 + y / 260) * Math.sin(1.1 + (x / W) * 2.2); }
  cv.remap(src, dst, mx, my, cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  const wavy = { data: new Uint8ClampedArray(dst.data), width: W, height: H };
  [src, dst, mx, my].forEach((m) => m.delete());
  const t0 = performance.now();
  const fixed = straightenLines(cv, wavy);
  const ms = Math.round(performance.now() - t0);
  await save(wavy, path.join(out, `${name}_wavy.png`));
  await save(fixed.img, path.join(out, `${name}_straightened.png`));
  const before = mad(toGray(wavy), toGray(flat)), after = mad(toGray(fixed.img), toGray(flat));
  console.log(`     ${name}: wavy->original difference ${before.toFixed(2)} -> after straightening ${after.toFixed(2)}  (${ms} ms, largest correction ${fixed.shift.toFixed(1)}px)`);
  const sf = sharpness(flat), sw = sharpness(wavy), sx = sharpness(fixed.img);
  console.log(`     ${name}: line sharpness vs straight original: wavy ${(sw / sf * 100).toFixed(0)}%  ->  straightened ${(sx / sf * 100).toFixed(0)}%`);
  check(sx / sf > 0.7 && sx > sw * 1.4, `${name}: text lines are much straighter than the wavy version (see out/*_straightened.png)`);
}
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
