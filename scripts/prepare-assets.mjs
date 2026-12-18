// Copies OpenCV and the OCR engine + language files next to the app,
// so everything loads from the phone itself (works offline).
import fs from 'node:fs';
const cp = (from, to) => { fs.mkdirSync(to.replace(/\/[^/]+$/, ''), { recursive: true }); fs.copyFileSync(from, to); };
cp('node_modules/@techstark/opencv-js/dist/opencv.js', 'public/opencv.js');
cp('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js');
cp('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'public/ocr/core/tesseract-core-simd-lstm.wasm.js');
for (const l of ['eng', 'mal']) cp(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `public/ocr/lang/${l}.traineddata.gz`);
console.log('assets copied to public/');
