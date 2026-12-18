// Copies OpenCV and the OCR engine + language files next to the app,
// so everything loads from the phone itself (works offline).
import fs from 'node:fs';
import zlib from 'node:zlib';
const cp = (from, to) => { fs.mkdirSync(to.replace(/\/[^/]+$/, ''), { recursive: true }); fs.copyFileSync(from, to); };
cp('node_modules/@techstark/opencv-js/dist/opencv.js', 'public/opencv.js');
cp('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js');
cp('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'public/ocr/core/tesseract-core-simd-lstm.wasm.js');
// language files are stored un-zipped: Android's build tools silently unzip/rename *.gz assets
fs.mkdirSync('public/ocr/lang', { recursive: true });
for (const l of ['eng', 'mal']) {
  fs.writeFileSync(`public/ocr/lang/${l}.traineddata`, zlib.gunzipSync(fs.readFileSync(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`)));
}
console.log('assets copied to public/');
