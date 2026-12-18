// usage: node test/test-ocr.mjs <eng|mal|eng+mal> <image>
import { createWorker, OEM } from 'tesseract.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const [lang = 'eng', img = path.join(here, 'out', 'sample1_bw.png')] = process.argv.slice(2);
const langs = lang.split('+');
// every language file is looked up in one folder, so use the folder of the first and copy others in
import fs from 'node:fs';
const tmp = '/tmp/tess-lang';
fs.mkdirSync(tmp, { recursive: true });
for (const l of langs) fs.copyFileSync(path.join(here, '..', 'node_modules', '@tesseract.js-data', l, '4.0.0_best_int', l + '.traineddata.gz'), path.join(tmp, l + '.traineddata.gz'));
const t0 = Date.now();
const worker = await createWorker(langs, OEM.LSTM_ONLY, { langPath: tmp, gzip: true, cachePath: '/tmp/tess-cache' });
const { data } = await worker.recognize(img);
console.log('ms', Date.now() - t0, 'conf', Math.round(data.confidence));
console.log(data.text.trim());
await worker.terminate();
