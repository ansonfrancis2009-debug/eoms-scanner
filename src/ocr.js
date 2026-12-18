// Text recognition for scanned pages.
//  - offline: Tesseract (English + Malayalam printed text), runs on the phone itself
//  - online : Google Gemini (handwriting / best Malayalam), needs the user's own API key
const abs = (p) => new URL(p, document.baseURI).href;
let worker = null;

export async function ocrOffline(blob, onStatus) {
  if (!worker) {
    onStatus && onStatus('ഒ സി ആർ എഞ്ചിൻ ലോഡ് ചെയ്യുന്നു…');
    const T = await import('tesseract.js');
    const createWorker = T.createWorker || T.default.createWorker;
    worker = await createWorker(['eng', 'mal'], 1 /* LSTM only */, {
      workerPath: abs('ocr/worker.min.js'),
      corePath: abs('ocr/core/tesseract-core-simd-lstm.wasm.js'),
      langPath: abs('ocr/lang'),
      gzip: false,
      workerBlobURL: false,
      cacheMethod: 'none',
    });
  }
  const { data } = await worker.recognize(blob);
  return (data.text || '').trim();
}

const PROMPT =
  'Transcribe all the text in this scanned document exactly as written. ' +
  'It may contain Malayalam and English, printed or handwritten. ' +
  'Keep the line breaks; write tables as plain text rows. Output only the text, nothing else.';

function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

export async function ocrGemini(blob, { key, model }) {
  if (!key) throw new Error('Gemini API key കൊടുത്തിട്ടില്ല (⚙ സെറ്റിങ്സ്)');
  const body = {
    contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: blob.type || 'image/jpeg', data: await blobToBase64(blob) } }] }],
    generationConfig: { temperature: 0 },
  };
  let r;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error('ഇന്റർനെറ്റ് ഇല്ല അല്ലെങ്കിൽ Gemini ലഭ്യമല്ല');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'Gemini പിഴവ് ' + r.status);
  const parts = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
  return ((parts || []).map((p) => p.text || '').join('') || '').trim();
}
