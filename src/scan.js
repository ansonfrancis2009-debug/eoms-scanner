// EOMS Scanner - scan core. Works on plain {data, width, height} RGBA images,
// so the same code runs in the phone (WebView) and in the node tests.

export const PRESETS = {
  // normal: good quality for filing
  normal: { maxSide: 2339, quality: 0.88 },
  // reduce: smallest size that is still readable (for BIMS / portal uploads).
  // B/W pages become 1-bit images at ~150 dpi (about 25-30 KB a page).
  reduce: { maxSide: 1754, quality: 0.45, bilevel: true },
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Order 4 points as [top-left, top-right, bottom-right, bottom-left]. */
export function orderCorners(pts) {
  const bySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const byDiff = [...pts].sort((a, b) => a.x - a.y - (b.x - b.y));
  const tl = bySum[0], br = bySum[3];
  const bl = byDiff[0], tr = byDiff[3];
  return [tl, tr, br, bl];
}

export function defaultCorners(width, height, inset = 0.04) {
  const dx = width * inset, dy = height * inset;
  return [
    { x: dx, y: dy },
    { x: width - dx, y: dy },
    { x: width - dx, y: height - dy },
    { x: dx, y: height - dy },
  ];
}

function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i].x * p[j].y - p[j].x * p[i].y;
  }
  return Math.abs(a) / 2;
}

function isConvexQuad(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cr === 0) continue;
    const s = cr > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/**
 * Find the paper in a photo. Returns {corners, found}.
 * corners are in the coordinates of the image passed in.
 */
export function detectCorners(cv, img) {
  const toDelete = [];
  const keep = (m) => (toDelete.push(m), m);
  try {
    const src = keep(cv.matFromImageData(img));
    const scale = Math.min(1, 720 / Math.max(img.width, img.height));
    const small = keep(new cv.Mat());
    cv.resize(src, small, new cv.Size(Math.round(img.width * scale), Math.round(img.height * scale)), 0, 0, cv.INTER_AREA);
    const gray = keep(new cv.Mat());
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    const imgArea = small.cols * small.rows;

    const candidates = [];
    const collect = (binary) => {
      const contours = new cv.MatVector();
      const hier = new cv.Mat();
      cv.findContours(binary, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        const area = cv.contourArea(c);
        if (area > imgArea * 0.12 && area < imgArea * 0.985) {
          const hull = new cv.Mat();
          cv.convexHull(c, hull);
          const peri = cv.arcLength(hull, true);
          const approx = new cv.Mat();
          cv.approxPolyDP(hull, approx, 0.025 * peri, true);
          let quad = null, quality = 0;
          if (approx.rows === 4) {
            quad = [];
            for (let k = 0; k < 4; k++) quad.push({ x: approx.data32S[k * 2], y: approx.data32S[k * 2 + 1] });
            quad = orderCorners(quad);
            if (isConvexQuad(quad)) quality = 1; else quad = null;
          }
          if (!quad) {
            const r = cv.minAreaRect(hull);
            const v = cv.RotatedRect.points(r);
            quad = orderCorners(v.map((p) => ({ x: p.x, y: p.y })));
            quality = 0.8;
          }
          candidates.push({ quad, score: polyArea(quad) * quality });
          hull.delete(); approx.delete();
        }
        c.delete();
      }
      contours.delete(); hier.delete();
    };

    // A) edges
    const edges = keep(new cv.Mat());
    cv.Canny(gray, edges, 40, 120);
    const k3 = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    cv.dilate(edges, edges, k3, new cv.Point(-1, -1), 2);
    // close the border so contours of the page touch each other
    collect(edges);

    // B) bright paper vs darker desk (Otsu), and the opposite
    for (const inv of [false, true]) {
      const bin = keep(new cv.Mat());
      cv.threshold(gray, bin, 0, 255, (inv ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY) | cv.THRESH_OTSU);
      const k7 = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
      cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k7);
      cv.morphologyEx(bin, bin, cv.MORPH_OPEN, k7);
      collect(bin);
    }

    if (!candidates.length) return { corners: defaultCorners(img.width, img.height), found: false };
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0].quad.map((p) => ({ x: p.x / scale, y: p.y / scale }));
    // pull the corners in a hair: the edge detector tends to land on the desk side of the paper edge
    const cx = best.reduce((a, p) => a + p.x, 0) / 4, cy = best.reduce((a, p) => a + p.y, 0) / 4;
    const inset = best.map((p) => ({ x: p.x + (cx - p.x) * 0.012, y: p.y + (cy - p.y) * 0.012 }));
    return { corners: inset, found: true };
  } finally {
    toDelete.forEach((m) => m.delete && m.delete());
  }
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Real width/height ratio of the sheet from its 4 photographed corners
 * (Zhang & He, "Whiteboard scanning"; camera principal point = image centre).
 * Returns null when it cannot be estimated (sheet almost fronto-parallel).
 */
export function estimateAspect(corners, imgW, imgH) {
  const u0 = imgW / 2, v0 = imgH / 2;
  const [tl, tr, br, bl] = corners;
  const m1 = [tl.x - u0, tl.y - v0, 1], m2 = [tr.x - u0, tr.y - v0, 1];
  const m3 = [bl.x - u0, bl.y - v0, 1], m4 = [br.x - u0, br.y - v0, 1];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  if (!isFinite(k2) || !isFinite(k3)) return null;
  const n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 * m2[2] - m1[2]];
  const n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 * m3[2] - m1[2]];
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  if (!(f2 > 0) || !isFinite(f2)) return null;
  const f = Math.sqrt(f2);
  const q = (n) => (n[0] / f) ** 2 + (n[1] / f) ** 2 + n[2] ** 2; // |A^-1 n|^2 (centred coords)
  const r = Math.sqrt(q(n2) / q(n3));
  if (!isFinite(r) || r < 0.35 || r > 2.8) return null;
  return r; // width / height
}

/** Perspective-correct the page into a flat rectangle of the right proportions. */
export function warpPage(cv, img, corners, maxSide = 2000) {
  const [tl, tr, br, bl] = corners;
  let w = Math.max(dist(tl, tr), dist(bl, br));
  let h = Math.max(dist(tl, bl), dist(tr, br));
  const ratio = estimateAspect(corners, img.width, img.height);
  if (ratio) {
    // keep the larger of the measured sizes, fix the proportions
    if (w / h > ratio) h = w / ratio; else w = h * ratio;
  }
  const s = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(16, Math.round(w * s));
  h = Math.max(16, Math.round(h * s));
  const src = cv.matFromImageData(img);
  const dst = new cv.Mat();
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y]);
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w - 1, 0, w - 1, h - 1, 0, h - 1]);
  const M = cv.getPerspectiveTransform(srcPts, dstPts);
  cv.warpPerspective(src, dst, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  const out = { data: new Uint8ClampedArray(dst.data), width: w, height: h };
  [src, dst, srcPts, dstPts, M].forEach((m) => m.delete());
  return out;
}

/** Estimate the paper background (removes shadows, creases and uneven light). */
function backgroundOf(cv, gray) {
  const f = 4;
  const sw = Math.max(8, Math.round(gray.cols / f));
  const sh = Math.max(8, Math.round(gray.rows / f));
  const small = new cv.Mat();
  cv.resize(gray, small, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
  const k = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7));
  cv.dilate(small, small, k); // wipes thin dark text strokes
  cv.medianBlur(small, small, 15);
  cv.GaussianBlur(small, small, new cv.Size(9, 9), 0);
  const bg = new cv.Mat();
  cv.resize(small, bg, new cv.Size(gray.cols, gray.rows), 0, 0, cv.INTER_LINEAR);
  small.delete(); k.delete();
  return bg;
}

/**
 * mode: 'bw' (black & white), 'gray', 'color'. Returns RGBA image.
 */
export function enhancePage(cv, img, mode = 'bw') {
  const rgba = cv.matFromImageData(img);
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const bg = backgroundOf(cv, gray);
  const out = new cv.Mat();

  if (mode === 'color') {
    const ch = new cv.MatVector();
    cv.split(rgba, ch);
    for (let i = 0; i < 3; i++) {
      const c = ch.get(i);
      cv.divide(c, bg, c, 255);
      ch.set(i, c);
      c.delete();
    }
    cv.merge(ch, out);
    ch.delete();
  } else {
    const norm = new cv.Mat();
    cv.divide(gray, bg, norm, 255);
    // light sharpening so thin strokes stay crisp
    const blur = new cv.Mat();
    cv.GaussianBlur(norm, blur, new cv.Size(0, 0), 1.2);
    cv.addWeighted(norm, 1.6, blur, -0.6, 0, norm);
    blur.delete();
    // levels: stretch so ink is really dark and paper really white
    const lut = new cv.Mat(1, 256, cv.CV_8U);
    for (let i = 0; i < 256; i++) lut.data[i] = Math.max(0, Math.min(255, Math.round(((i - 45) / (225 - 45)) * 255)));
    const st = new cv.Mat();
    cv.LUT(norm, lut, st);
    if (mode === 'bw') {
      // Ink = clearly dark pixels (seeds) plus the soft edge pixels around them.
      // Broad grey creases / shadow bands have no really dark core, so they are wiped to white.
      // The ink itself keeps its smooth grey edges (not a harsh 1-bit image) for good quality.
      const mask = new cv.Mat(), seed = new cv.Mat();
      cv.threshold(norm, mask, 190, 255, cv.THRESH_BINARY_INV);
      cv.threshold(norm, seed, 120, 255, cv.THRESH_BINARY_INV);
      const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      for (let i = 0; i < 2; i++) { // grow 2px: enough for the anti-aliased rim, too little to follow a crease
        cv.dilate(seed, seed, k3);
        cv.bitwise_and(seed, mask, seed);
      }
      const paper = new cv.Mat();
      cv.bitwise_not(seed, paper); // 255 where there is no ink
      cv.max(st, paper, st);
      k3.delete(); mask.delete(); seed.delete(); paper.delete();
    }
    cv.cvtColor(st, out, cv.COLOR_GRAY2RGBA);
    lut.delete(); st.delete();
    norm.delete();
  }
  if (out.type() === cv.CV_8UC3) cv.cvtColor(out, out, cv.COLOR_RGB2RGBA);
  const res = { data: new Uint8ClampedArray(out.data), width: out.cols, height: out.rows };
  [rgba, gray, bg, out].forEach((m) => m.delete());
  return res;
}

export function rotate90(img, times = 1) {
  let cur = img;
  for (let t = 0; t < ((times % 4) + 4) % 4; t++) {
    const { width: w, height: h, data } = cur;
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        const d = (x * h + (h - 1 - y)) * 4; // clockwise
        out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
      }
    }
    cur = { data: out, width: h, height: w };
  }
  return cur;
}

/** Pack an RGBA black/white image into 1 bit per pixel (1 = white), rows padded to bytes. */
export function packBilevel(img, threshold = 128) {
  const { data, width, height } = img;
  const rb = (width + 7) >> 3;
  const bits = new Uint8Array(rb * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4] >= threshold) bits[y * rb + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return bits;
}

/**
 * Straighten wavy text lines (crumpled / curled paper). The text lines of the centre of the page
 * are taken as the reference; every vertical strip is slid up/down until its lines match them.
 * Pages that are already straight are returned untouched.
 * Returns { img, shift } where shift = largest correction in pixels (0 when nothing was done).
 */
export function straightenLines(cv, img, { strips = 14, windows = 10, minShift = 0.004 } = {}) {
  const W = img.width, H = img.height;
  const src = cv.matFromImageData(img);
  const gray = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const bg = backgroundOf(cv, gray);
  const ink = new cv.Mat();
  cv.subtract(bg, gray, ink); // dark things on the paper = positive
  // work at a lower resolution: ~700 rows
  const f = Math.min(1, 700 / H);
  const Wd = Math.max(strips * 8, Math.round(W * f)), Hd = Math.round(H * f);
  const small = new cv.Mat();
  cv.resize(ink, small, new cv.Size(Wd, Hd), 0, 0, cv.INTER_AREA);
  const d = small.data;
  const sw = Wd / strips;
  const prof = [];
  for (let k = 0; k < strips; k++) {
    const p = new Float32Array(Hd);
    const x0 = Math.floor(k * sw), x1 = Math.floor((k + 1) * sw);
    for (let y = 0; y < Hd; y++) { let a = 0; for (let x = x0; x < x1; x++) a += d[y * Wd + x]; p[y] = a / (x1 - x0); }
    // remove the slow background level so only the line structure is compared
    const sm = new Float32Array(Hd); const r = 12;
    for (let y = 0; y < Hd; y++) { let a = 0, n = 0; for (let t = Math.max(0, y - r); t <= Math.min(Hd - 1, y + r); t++) { a += p[t]; n++; } sm[y] = a / n; }
    for (let y = 0; y < Hd; y++) p[y] -= sm[y];
    prof.push(p);
  }
  const ref = prof[Math.floor(strips / 2)];
  const S = Math.max(3, Math.round(Hd * 0.03));
  const block = Hd / windows, half = Math.round(block); // window = 2*block rows
  const shifts = Array.from({ length: windows }, () => new Float32Array(strips));
  for (let j = 0; j < windows; j++) {
    const c = Math.round((j + 0.5) * block);
    const y0 = Math.max(0, c - half), y1 = Math.min(Hd, c + half);
    let refE = 0; for (let y = y0; y < y1; y++) refE += ref[y] * ref[y];
    for (let k = 0; k < strips; k++) {
      let best = 0, bestScore = -2;
      if (refE > 1e-3) {
        for (let s = -S; s <= S; s++) {
          let dot = 0, e = 0;
          for (let y = y0; y < y1; y++) { const t = y + s; if (t < 0 || t >= Hd) continue; dot += ref[y] * prof[k][t]; e += prof[k][t] * prof[k][t]; }
          const ncc = e > 1e-3 ? dot / Math.sqrt(refE * e) : -1;
          const score = ncc - 0.02 * (Math.abs(s) / S); // prefer the smaller shift when equally good
          if (score > bestScore) { bestScore = score; best = s; }
        }
      }
      shifts[j][k] = bestScore > 0.45 ? best : NaN; // unsure -> fill from neighbours below
    }
  }
  // fill unsure cells (nearest valid along the strip, then along y), then smooth
  for (let k = 0; k < strips; k++) {
    for (let j = 0; j < windows; j++) {
      if (!Number.isNaN(shifts[j][k])) continue;
      let v = 0;
      for (let t = 1; t < windows && !v; t++) {
        const a = j - t >= 0 ? shifts[j - t][k] : NaN, b = j + t < windows ? shifts[j + t][k] : NaN;
        if (!Number.isNaN(a)) v = a; else if (!Number.isNaN(b)) v = b;
      }
      shifts[j][k] = v;
    }
  }
  const sm = shifts.map((row) => row.slice());
  for (let j = 0; j < windows; j++) for (let k = 0; k < strips; k++) {
    const vals = [];
    for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
      const jj = j + dj, kk = k + dk;
      if (jj >= 0 && jj < windows && kk >= 0 && kk < strips) vals.push(shifts[jj][kk]);
    }
    vals.sort((a, b) => a - b);
    sm[j][k] = vals[Math.floor(vals.length / 2)];
  }
  let maxShift = 0;
  for (let j = 0; j < windows; j++) for (let k = 0; k < strips; k++) maxShift = Math.max(maxShift, Math.abs(sm[j][k]));
  const result = { img, shift: 0 };
  if (maxShift / Hd >= minShift) {
    const grid = new cv.Mat(windows, strips, cv.CV_32F);
    for (let j = 0; j < windows; j++) for (let k = 0; k < strips; k++) grid.data32F[j * strips + k] = sm[j][k] / f; // back to full-size pixels
    const field = new cv.Mat();
    cv.resize(grid, field, new cv.Size(W, H), 0, 0, cv.INTER_LINEAR);
    cv.GaussianBlur(field, field, new cv.Size(0, 0), Math.max(2, H / 150));
    const mapX = new cv.Mat(H, W, cv.CV_32F), mapY = new cv.Mat(H, W, cv.CV_32F);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { mapX.data32F[y * W + x] = x; mapY.data32F[y * W + x] = y + field.data32F[y * W + x]; }
    const out = new cv.Mat();
    cv.remap(src, out, mapX, mapY, cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    result.img = { data: new Uint8ClampedArray(out.data), width: W, height: H };
    result.shift = maxShift / f;
    [grid, field, mapX, mapY, out].forEach((m) => m.delete());
  }
  [src, gray, bg, ink, small].forEach((m) => m.delete());
  return result;
}
