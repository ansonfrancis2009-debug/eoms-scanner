import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { detectCorners, warpPage, straightenLines, enhancePage, defaultCorners, rotate90, PRESETS, packBilevel } from './scan.js';
import { buildPdf } from './pdf.js';
import { ocrOffline, ocrGemini } from './ocr.js';

const $ = (s) => document.querySelector(s);
const ORIG_MAX = 2200; // longest side kept from the camera photo (A4 at ~190 dpi; keeps scanning quick)

// ---------------------------------------------------------------- OpenCV (loaded on first use)
let cvPromise = null;
// OpenCV.js is loaded as a plain script from the app itself (offline). Its module object is
// "thenable", so it must travel inside {cv} instead of being returned straight from async code.
function getCv() {
  if (!cvPromise) {
    cvPromise = (async () => {
      if (!window.cv) {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = new URL('opencv.js', document.baseURI).href;
          s.onload = res;
          s.onerror = () => rej(new Error('OpenCV ലോഡ് ആയില്ല'));
          document.head.appendChild(s);
        });
      }
      const cv = await window.cv;
      return { cv };
    })();
  }
  return cvPromise;
}

// ---------------------------------------------------------------- small helpers
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}
function busy(text) {
  $('#busyText').textContent = text || '';
  $('#busy').classList.toggle('hidden', !text);
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const kb = (n) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(2) + ' MB');

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
async function blobToImageData(blob, maxSide) {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return ctx.getImageData(0, 0, w, h);
}
function imageDataToBlob(img, type, q) {
  const c = makeCanvas(img.width, img.height);
  c.getContext('2d').putImageData(img, 0, 0);
  return new Promise((res) => c.toBlob(res, type, q));
}
const canvasToBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));

// ---------------------------------------------------------------- pages
/** page = { id, orig: Blob(jpeg), corners, mode, res: Blob, thumb: url, w, h } */
const pages = [];
let uid = 1;

async function renderPage(p) {
  const { cv } = await getCv();
  const orig = await blobToImageData(p.orig, ORIG_MAX);
  let flat = warpPage(cv, orig, p.corners);
  if (p.straighten !== false) flat = straightenLines(cv, flat).img;
  const out = enhancePage(cv, flat, p.mode);
  const img = new ImageData(out.data, out.width, out.height);
  p.res = p.mode === 'bw' ? await imageDataToBlob(img, 'image/png') : await imageDataToBlob(img, 'image/jpeg', 0.93);
  p.w = out.width; p.h = out.height;
  const tw = 360, th = Math.round((360 * out.height) / out.width);
  const tc = makeCanvas(tw, th);
  const tctx = tc.getContext('2d');
  tctx.imageSmoothingQuality = 'high';
  const full = makeCanvas(out.width, out.height);
  full.getContext('2d').putImageData(img, 0, 0);
  tctx.drawImage(full, 0, 0, tw, th);
  const tb = await canvasToBlob(tc, 'image/jpeg', 0.85);
  if (p.thumb) URL.revokeObjectURL(p.thumb);
  p.thumb = URL.createObjectURL(tb);
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
  if (!files.length) return;
  try {
    busy('ലോഡ് ചെയ്യുന്നു…');
    await nextFrame();
    const { cv } = await getCv();
    for (let i = 0; i < files.length; i++) {
      busy(`പേജ് ${i + 1} / ${files.length} സ്കാൻ ചെയ്യുന്നു…`);
      await nextFrame();
      const img = await blobToImageData(files[i], ORIG_MAX);
      const { corners, found } = detectCorners(cv, img);
      const orig = await imageDataToBlob(img, 'image/jpeg', 0.92);
      const p = { id: uid++, orig, corners, mode: 'bw', straighten: true, res: null, thumb: null, w: 0, h: 0 };
      await renderPage(p);
      pages.push(p);
      renderGrid();
      if (!found) toast('പേപ്പറിന്റെ അരിക് കണ്ടില്ല - പേജ് തൊട്ട് ക്രോപ്പ് ശരിയാക്കുക');
    }
  } catch (e) {
    console.error(e);
    toast('പിഴവ്: ' + (e.message || e));
  } finally {
    busy('');
  }
}

function renderGrid() {
  const grid = $('#grid');
  grid.innerHTML = '';
  pages.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'card';
    d.innerHTML = `<img alt=""><div class="meta"><span class="no">${i + 1}</span><span>${p.mode === 'bw' ? 'B/W' : p.mode === 'gray' ? 'ഗ്രേ' : 'കളർ'}</span></div>`;
    d.querySelector('img').src = p.thumb;
    d.addEventListener('click', () => openSheet(i));
    grid.appendChild(d);
  });
  const has = pages.length > 0;
  $('#empty').classList.toggle('hidden', has);
  $('#grid').classList.toggle('hidden', !has);
  $('#bar').classList.toggle('hidden', !has);
  $('#count').textContent = has ? `${pages.length} പേജ്` : '';
}

// ---------------------------------------------------------------- overlays + Android back button
const overlayStack = [];
function pushOverlay(el, onClose) {
  el.classList.remove('hidden');
  overlayStack.push({ el, onClose });
  history.pushState({ o: overlayStack.length }, '');
}
function closeOverlay() { // programmatic close (buttons)
  if (overlayStack.length) history.back();
}
window.addEventListener('popstate', () => {
  const top = overlayStack.pop();
  if (top) { top.el.classList.add('hidden'); top.onClose && top.onClose(); }
});

// ---------------------------------------------------------------- page options sheet
let sheetIndex = -1;
function openSheet(i) {
  sheetIndex = i;
  $('#sheetTitle').textContent = `പേജ് ${i + 1}`;
  pushOverlay($('#sheet'));
}
$('#sheet').addEventListener('click', async (e) => {
  if (e.target === $('#sheet')) return closeOverlay();
  const act = e.target.closest('[data-sheet]')?.dataset.sheet;
  if (!act) return;
  const i = sheetIndex;
  closeOverlay();
  if (act === 'edit') setTimeout(() => openEditor(i), 50);
  if (act === 'view') setTimeout(() => openViewer(i), 50);
  if (act === 'left' && i > 0) { [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]]; renderGrid(); }
  if (act === 'right' && i < pages.length - 1) { [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]]; renderGrid(); }
  if (act === 'delete') {
    const [gone] = pages.splice(i, 1);
    if (gone.thumb) URL.revokeObjectURL(gone.thumb);
    renderGrid();
  }
});

// ---------------------------------------------------------------- editor (crop corners + mode)
const ed = { page: null, img: null, corners: null, mode: 'bw', straighten: true, scale: 1, drag: -1, base: null, rotated: false };
const edCanvas = $('#edCanvas');

function drawEditor() {
  const ctx = edCanvas.getContext('2d');
  ctx.clearRect(0, 0, edCanvas.width, edCanvas.height);
  ctx.drawImage(ed.base, 0, 0, edCanvas.width, edCanvas.height);
  const pts = ed.corners.map((p) => ({ x: p.x * ed.scale, y: p.y * ed.scale }));
  ctx.fillStyle = 'rgba(21,101,192,0.18)';
  ctx.strokeStyle = '#42a5f5';
  ctx.lineWidth = 3;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  pts.forEach((p) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
  });
}

function layoutEditor() {
  const stage = $('#edStage');
  const maxW = stage.clientWidth - 16, maxH = stage.clientHeight - 16;
  const s = Math.min(maxW / ed.img.width, maxH / ed.img.height);
  ed.scale = s;
  edCanvas.width = Math.round(ed.img.width * s);
  edCanvas.height = Math.round(ed.img.height * s);
  edCanvas.style.width = edCanvas.width + 'px';
  edCanvas.style.height = edCanvas.height + 'px';
  const tmp = makeCanvas(ed.img.width, ed.img.height);
  tmp.getContext('2d').putImageData(ed.img, 0, 0);
  ed.base = tmp;
  drawEditor();
}

function setModeButtons() {
  document.querySelectorAll('#edModes .mode').forEach((b) => b.classList.toggle('on', b.dataset.mode === ed.mode));
}

async function openEditor(i) {
  const p = pages[i];
  busy('തുറക്കുന്നു…');
  await nextFrame();
  ed.page = p;
  ed.img = await blobToImageData(p.orig, ORIG_MAX);
  ed.corners = p.corners.map((c) => ({ ...c }));
  ed.mode = p.mode;
  ed.straighten = p.straighten !== false;
  $('#edStraight').classList.toggle('on', ed.straighten);
  ed.rotated = false;
  busy('');
  $('#edTitle').textContent = `പേജ് ${i + 1}`;
  setModeButtons();
  pushOverlay($('#editor'));
  await nextFrame();
  layoutEditor();
}

function pointerPos(e) {
  const r = edCanvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * edCanvas.width, y: ((e.clientY - r.top) / r.height) * edCanvas.height };
}
edCanvas.addEventListener('pointerdown', (e) => {
  const q = pointerPos(e);
  let best = -1, bd = 60; // px radius to grab a handle
  ed.corners.forEach((c, i) => {
    const d = Math.hypot(c.x * ed.scale - q.x, c.y * ed.scale - q.y);
    if (d < bd) { bd = d; best = i; }
  });
  ed.drag = best;
  if (best >= 0) edCanvas.setPointerCapture(e.pointerId);
});
edCanvas.addEventListener('pointermove', (e) => {
  if (ed.drag < 0) return;
  const q = pointerPos(e);
  ed.corners[ed.drag] = {
    x: Math.min(ed.img.width - 1, Math.max(0, q.x / ed.scale)),
    y: Math.min(ed.img.height - 1, Math.max(0, q.y / ed.scale)),
  };
  drawEditor();
});
const endDrag = () => { ed.drag = -1; };
edCanvas.addEventListener('pointerup', endDrag);
edCanvas.addEventListener('pointercancel', endDrag);

$('#edAuto').addEventListener('click', async () => {
  const { cv } = await getCv();
  const { corners, found } = detectCorners(cv, ed.img);
  ed.corners = corners;
  drawEditor();
  if (!found) toast('അരിക് കണ്ടില്ല - കൈ കൊണ്ട് ശരിയാക്കുക');
});
$('#edFull').addEventListener('click', () => { ed.corners = defaultCorners(ed.img.width, ed.img.height, 0.01); drawEditor(); });
$('#edRotate').addEventListener('click', async () => {
  busy('തിരിക്കുന്നു…');
  await nextFrame();
  const { cv } = await getCv();
  const r = rotate90(ed.img, 1);
  ed.img = new ImageData(r.data, r.width, r.height);
  ed.corners = detectCorners(cv, ed.img).corners;
  ed.rotated = true;
  layoutEditor();
  busy('');
});
$('#edStraight').addEventListener('click', () => { ed.straighten = !ed.straighten; $('#edStraight').classList.toggle('on', ed.straighten); });
$('#edModes').addEventListener('click', (e) => {
  const m = e.target.closest('.mode')?.dataset.mode;
  if (m) { ed.mode = m; setModeButtons(); }
});
$('#edCancel').addEventListener('click', closeOverlay);
$('#edDone').addEventListener('click', async () => {
  const p = ed.page;
  closeOverlay();
  busy('പ്രോസസ് ചെയ്യുന്നു…');
  await nextFrame();
  try {
    if (ed.rotated) p.orig = await imageDataToBlob(ed.img, 'image/jpeg', 0.92);
    p.corners = ed.corners.map((c) => ({ ...c }));
    p.mode = ed.mode;
    p.straighten = ed.straighten;
    await renderPage(p);
    renderGrid();
  } catch (e) {
    console.error(e);
    toast('പിഴവ്: ' + (e.message || e));
  } finally {
    busy('');
  }
});

// ---------------------------------------------------------------- PDF export
let lastPdf = null;

async function exportPdf(presetName) {
  if (!pages.length) return;
  const preset = PRESETS[presetName];
  try {
    busy('PDF ഉണ്ടാക്കുന്നു…');
    await nextFrame();
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      busy(`PDF ഉണ്ടാക്കുന്നു… ${i + 1} / ${pages.length}`);
      await nextFrame();
      const p = pages[i];
      const bmp = await createImageBitmap(p.res);
      const s = Math.min(1, preset.maxSide / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
      const c = makeCanvas(w, h);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      if (preset.bilevel && p.mode === 'bw') {
        out.push({ bits: packBilevel(ctx.getImageData(0, 0, w, h)), width: w, height: h });
      } else {
        const jb = await canvasToBlob(c, 'image/jpeg', preset.quality);
        out.push({ jpeg: new Uint8Array(await jb.arrayBuffer()), width: w, height: h });
      }
    }
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `Scan_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
    const bytes = await buildPdf(out, { numbers: true, title: name });
    lastPdf = { bytes, name };
    $('#saveInfo').textContent = `${pages.length} പേജ് · ${kb(bytes.length)}${presetName === 'reduce' ? ' (ചെറുതാക്കിയത്)' : ''}`;
    $('#saveName').value = name;
    pushOverlay($('#save'));
  } catch (e) {
    console.error(e);
    toast('PDF പിഴവ്: ' + (e.message || e));
  } finally {
    busy('');
  }
}

function toBase64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
const cleanName = (n) => (n.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'Scan').replace(/\.pdf$/i, '') + '.pdf';

$('#saveShare').addEventListener('click', async () => {
  if (!lastPdf) return;
  const file = cleanName($('#saveName').value);
  try {
    if (Capacitor.isNativePlatform()) {
      const r = await Filesystem.writeFile({ path: file, data: toBase64(lastPdf.bytes), directory: Directory.Cache });
      await Share.share({ title: file, url: r.uri, dialogTitle: 'PDF ഷെയർ / സേവ്' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([lastPdf.bytes], { type: 'application/pdf' }));
      a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
    }
  } catch (e) {
    if (!/cancel/i.test(String(e && e.message))) { console.error(e); toast('ഷെയർ പിഴവ്: ' + (e.message || e)); }
  }
});
$('#saveClose').addEventListener('click', closeOverlay);
$('#save').addEventListener('click', (e) => { if (e.target === $('#save')) closeOverlay(); });

// ---------------------------------------------------------------- buttons + file inputs
const camIn = $('#fileCam'), galIn = $('#fileGal');
document.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'camera') camIn.click();
  if (act === 'gallery') galIn.click();
  if (act === 'ocr') openOcr();
  if (act === 'pdf') exportPdf('normal');
  if (act === 'reduce') exportPdf('reduce');
});
for (const inp of [camIn, galIn]) {
  inp.addEventListener('change', async () => {
    const files = [...inp.files];
    inp.value = '';
    await addFiles(files);
  });
}
window.addEventListener('resize', () => { if (!$('#editor').classList.contains('hidden') && ed.img) layoutEditor(); });

// ---------------------------------------------------------------- page viewer
function openViewer(i) {
  const p = pages[i];
  const url = URL.createObjectURL(p.res);
  $('#viewImg').src = url;
  $('#viewTitle').textContent = `പേജ് ${i + 1}`;
  $('#viewStage').classList.remove('zoom');
  pushOverlay($('#viewer'), () => URL.revokeObjectURL(url));
}
$('#viewClose').addEventListener('click', closeOverlay);
$('#viewZoom').addEventListener('click', () => $('#viewStage').classList.toggle('zoom'));

// ---------------------------------------------------------------- settings (Gemini key for handwriting OCR)
const store = {
  get: (k, d = '') => { try { return localStorage.getItem(k) || d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const DEFAULT_MODEL = 'gemini-2.5-flash';
$('#btnSettings').addEventListener('click', () => {
  $('#setKey').value = store.get('eoms_gemini_key');
  $('#setModel').value = store.get('eoms_gemini_model', DEFAULT_MODEL);
  pushOverlay($('#settings'));
});
$('#setSave').addEventListener('click', () => {
  store.set('eoms_gemini_key', $('#setKey').value.trim());
  store.set('eoms_gemini_model', $('#setModel').value.trim() || DEFAULT_MODEL);
  closeOverlay();
  toast('സേവ് ചെയ്തു');
});
$('#settings').addEventListener('click', (e) => { if (e.target === $('#settings')) closeOverlay(); });

// ---------------------------------------------------------------- OCR
function openOcr() {
  if (!pages.length) return;
  $('#ocrSetup').classList.remove('hidden');
  $('#ocrOut').classList.add('hidden');
  pushOverlay($('#ocr'));
}
$('#ocrClose').addEventListener('click', closeOverlay);
$('#ocr').addEventListener('click', (e) => { if (e.target === $('#ocr')) closeOverlay(); });

$('#ocrRun').addEventListener('click', async () => {
  const engine = document.querySelector('input[name="eng"]:checked').value;
  const key = store.get('eoms_gemini_key');
  if (engine === 'gemini' && !key) { toast('⚙ സെറ്റിങ്സിൽ Gemini key കൊടുക്കുക'); return; }
  const parts = [];
  try {
    for (let i = 0; i < pages.length; i++) {
      busy(`അക്ഷരങ്ങൾ വായിക്കുന്നു… പേജ് ${i + 1} / ${pages.length}`);
      await nextFrame();
      const text = engine === 'gemini'
        ? await ocrGemini(pages[i].res, { key, model: store.get('eoms_gemini_model', DEFAULT_MODEL) })
        : await ocrOffline(pages[i].res, busy);
      parts.push(pages.length > 1 ? `— പേജ് ${i + 1} —\n${text}` : text);
    }
    $('#ocrText').value = parts.join('\n\n');
    $('#ocrSetup').classList.add('hidden');
    $('#ocrOut').classList.remove('hidden');
  } catch (e) {
    console.error(e);
    toast('OCR പിഴവ്: ' + (e.message || e));
  } finally {
    busy('');
  }
});
$('#ocrCopy').addEventListener('click', async () => {
  const t = $('#ocrText');
  try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); }
  toast('കോപ്പി ചെയ്തു');
});
$('#ocrShare').addEventListener('click', async () => {
  const bytes = new TextEncoder().encode($('#ocrText').value);
  const file = 'Scan_text_' + new Date().toISOString().slice(0, 10) + '.txt';
  try {
    if (Capacitor.isNativePlatform()) {
      const r = await Filesystem.writeFile({ path: file, data: toBase64(bytes), directory: Directory.Cache });
      await Share.share({ title: file, url: r.uri, dialogTitle: 'ടെക്സ്റ്റ് ഷെയർ' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' }));
      a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
    }
  } catch (e) {
    if (!/cancel/i.test(String(e && e.message))) toast('ഷെയർ പിഴവ്: ' + (e.message || e));
  }
});

renderGrid();
// load the scanner engine right away so the first scan does not wait for it
getCv().catch(() => {});

// test hook (used by the browser smoke test, harmless on the phone)
window.__eoms = { getCv, openOcr, pages, addFiles, exportPdf, get lastPdf() { return lastPdf; } };
