import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import cvp from '@techstark/opencv-js';
import { detectCorners, warpPage, enhancePage, defaultCorners, PRESETS, packBilevel } from '../src/scan.js';
import { buildPdf } from '../src/pdf.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'out');
fs.mkdirSync(outDir, { recursive: true });
const cv = await cvp;
const truth = JSON.parse(fs.readFileSync(path.join(here, 'truth.json'), 'utf8'));

async function load(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}
// same job the phone does with a canvas: scale down, optional gray, JPEG
async function encode(img, { maxSide, quality, bilevel }, gray, isBw) {
  if (bilevel && isBw) {
    const s0 = Math.min(1, maxSide / Math.max(img.width, img.height));
    const w0 = Math.round(img.width * s0), h0 = Math.round(img.height * s0);
    const g = await sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } })
      .resize(w0, h0, { kernel: 'lanczos3' }).greyscale().raw().toBuffer();
    const raw = new Uint8ClampedArray(w0 * h0 * 4);
    for (let i = 0; i < w0 * h0; i++) { raw[i * 4] = raw[i * 4 + 1] = raw[i * 4 + 2] = g[i]; raw[i * 4 + 3] = 255; }
    // threshold again after resizing so thin strokes stay solid
    return { bits: packBilevel({ data: raw, width: w0, height: h0 }), width: w0, height: h0 };
  }
  let p = sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } }).removeAlpha();
  const s = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.round(img.width * s), h = Math.round(img.height * s);
  if (s < 1) p = p.resize(w, h, { kernel: 'lanczos3' });
  if (gray) p = p.greyscale().toColourspace('srgb');
  const jpeg = await p.jpeg({ quality: Math.round(quality * 100), chromaSubsampling: '4:2:0', mozjpeg: false }).toBuffer();
  return { jpeg: new Uint8Array(jpeg), width: w, height: h };
}

let failed = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failed++; };

const pagesByMode = { bw: [], gray: [], color: [] };
for (const name of Object.keys(truth)) {
  const img = await load(path.join(here, name + '.jpg'));
  const t0 = performance.now();
  const { corners, found } = detectCorners(cv, img);
  const ms = Math.round(performance.now() - t0);
  const diag = Math.hypot(img.width, img.height);
  const err = corners.map((c, i) => Math.hypot(c.x - truth[name][i][0], c.y - truth[name][i][1]));
  const maxErr = Math.max(...err);
  check(found && maxErr < diag * 0.012, `${name}: corners found (max error ${maxErr.toFixed(1)}px of ${diag.toFixed(0)}px diag, ${ms} ms)`);

  const flat = warpPage(cv, img, corners);
  const ratio = flat.height / flat.width;
  check(Math.abs(ratio - 1754 / 1240) < 0.02, `${name}: flattened page ratio ${ratio.toFixed(3)} (A4-like ${(1754 / 1240).toFixed(3)})`);
  for (const mode of ['bw', 'gray', 'color']) {
    const t1 = performance.now();
    const e = enhancePage(cv, flat, mode);
    if (mode === 'bw') console.log(`     enhance bw ${Math.round(performance.now() - t1)} ms at ${flat.width}x${flat.height}`);
    await sharp(Buffer.from(e.data), { raw: { width: e.width, height: e.height, channels: 4 } }).png().toFile(path.join(outDir, `${name}_${mode}.png`));
    pagesByMode[mode].push(e);
    if (mode === 'bw') {
      let white = 0; for (let i = 0; i < e.data.length; i += 4) if (e.data[i] > 200) white++;
      const frac = white / (e.data.length / 4);
      check(frac > 0.8 && frac < 0.99, `${name}: B/W page is mostly white paper (${(frac * 100).toFixed(1)}% white), shadows/creases gone`);
    }
  }
}

// PDF: normal vs reduce
for (const mode of ['bw', 'color']) {
  const sizes = {};
  for (const preset of ['normal', 'reduce']) {
    const pages = [];
    for (const e of pagesByMode[mode]) pages.push(await encode(e, PRESETS[preset], mode !== 'color', mode === 'bw'));
    const bytes = await buildPdf(pages, { numbers: true, title: 'EOMS test' });
    const f = path.join(outDir, `test_${mode}_${preset}.pdf`);
    fs.writeFileSync(f, bytes);
    sizes[preset] = bytes.length;
    console.log(`     ${mode} ${preset}: ${(bytes.length / 1024).toFixed(0)} KB for ${pages.length} pages`);
  }
  check((mode === 'bw' ? sizes.reduce < sizes.normal * 0.4 : sizes.reduce < sizes.normal * 0.7), `${mode}: Reduce is much smaller than normal (${(sizes.reduce / 1024).toFixed(0)} vs ${(sizes.normal / 1024).toFixed(0)} KB)`);
}
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
