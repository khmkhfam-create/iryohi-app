// 端末内での文字認識（Tesseract.js）。画像は外部に送らず、保存もしない。
// Tesseract.js 本体・WASM・日本語データはすべて自分のオリジン（vendor/）から読み込む。
// 認識処理は Tesseract.js の Web Worker で動くので、画面は止まらない。

const BASE = new URL('../vendor/tesseract/', import.meta.url);
const abs = (p) => new URL(p, BASE).href;

/** オフライン準備で先に取得しておくファイル（scripts/vendor.mjs が作る一覧） */
let manifestPromise = null;
export function getOcrManifest() {
  manifestPromise ??= fetch(abs('manifest.json')).then((r) => {
    if (!r.ok) throw new Error('文字認識のファイル一覧を読み込めませんでした');
    return r.json();
  });
  return manifestPromise;
}

let tesseractPromise = null;
function loadTesseract() {
  tesseractPromise ??= import(abs('tesseract.esm.min.js')).then((m) => m.default ?? m);
  return tesseractPromise;
}

const STATUS_JA = {
  'loading tesseract core': '文字認識の準備中',
  'initializing tesseract': '文字認識の準備中',
  'initialized tesseract': '文字認識の準備中',
  'loading language traineddata': '日本語データを読み込み中',
  'loading language traineddata (from cache)': '日本語データを読み込み中',
  'loaded language traineddata': '日本語データを読み込み中',
  'initializing api': '文字認識の準備中',
  'initialized api': '文字認識の準備中',
  'recognizing text': '文字を読み取り中',
};

let workerPromise = null;
let progressHandler = null;

async function getWorker() {
  workerPromise ??= (async () => {
    const T = await loadTesseract();
    const worker = await T.createWorker('jpn', T.OEM?.LSTM_ONLY ?? 1, {
      workerPath: abs('worker.min.js'),
      corePath: abs('core/'),
      langPath: abs('lang/'),
      gzip: true,
      cacheMethod: 'none', // 日本語データは Service Worker のキャッシュだけに置く
      workerBlobURL: false, // blob: の Worker を使わない（CSP を厳しく保つため）
      logger: (m) => {
        if (!progressHandler) return;
        progressHandler({ label: STATUS_JA[m.status] ?? '処理中', progress: typeof m.progress === 'number' ? m.progress : 0 });
      },
    });
    await worker.setParameters({ preserve_interword_spaces: '1' });
    return worker;
  })();
  try {
    return await workerPromise;
  } catch (err) {
    workerPromise = null;
    throw err;
  }
}

/** 文字認識をやめ、メモリを解放する */
export async function terminateOcr() {
  const p = workerPromise;
  workerPromise = null;
  progressHandler = null;
  if (!p) return;
  try {
    const w = await p;
    await w.terminate();
  } catch { /* すでに終了している */ }
}

/**
 * 画像を縮小・グレースケール化し、明暗をはっきりさせた PNG にする。
 * 元の画像には手を加えない。作った Blob は認識後に参照を捨てる。
 * @param {Blob} file
 * @returns {Promise<Blob>}
 */
async function prepareImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { width: w0, height: h0 } = bitmap;
  const pixels = w0 * h0;
  const TARGET = 4_000_000; // 約 400 万画素
  let scale = Math.sqrt(TARGET / pixels);
  scale = Math.min(scale, pixels < 1_500_000 ? 2 : 1);
  const w = Math.max(1, Math.round(w0 * scale));
  const hgt = Math.max(1, Math.round(h0 * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, hgt);
  bitmap.close();

  const img = ctx.getImageData(0, 0, w, hgt);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    d[i] = y;
    hist[y]++;
  }
  // 明るさの下位 1%・上位 1% を基準にコントラストを広げる
  const n = w * hgt;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < n * 0.01;) lo++;
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < n * 0.01;) hi--;
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.min(255, Math.max(0, ((d[i] - lo) * 255) / range)) | 0;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を処理できませんでした'))), 'image/png');
  });
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/**
 * 1 枚の画像から文字を読み取る。
 * @param {Blob} file
 * @param {(p: {label: string, progress: number}) => void} [onProgress]
 * @returns {Promise<string>} 読み取った文字列
 */
export async function recognizeImage(file, onProgress) {
  progressHandler = onProgress ?? null;
  try {
    onProgress?.({ label: '画像を準備中', progress: 0 });
    let prepared = await prepareImage(file);
    const worker = await getWorker();
    const { data } = await worker.recognize(prepared);
    prepared = null; // 参照を捨てる
    return data?.text ?? '';
  } finally {
    progressHandler = null;
  }
}

/**
 * 文字認識のファイルを先に取得しておく（Service Worker がキャッシュする）。
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function prefetchOcrAssets(onProgress) {
  const manifest = await getOcrManifest();
  const files = manifest.files;
  let done = 0;
  onProgress?.(done, files.length);
  for (const f of files) {
    const res = await fetch(abs(f.path));
    if (!res.ok) throw new Error(`${f.path} を取得できませんでした`);
    await res.arrayBuffer();
    done++;
    onProgress?.(done, files.length);
  }
}

/** 日本語データがキャッシュ済みか（オフラインで文字認識できるか） */
export async function isOcrCached() {
  try {
    if (!('caches' in globalThis)) return false;
    const manifest = await getOcrManifest();
    let coreHit = false;
    for (const f of manifest.files) {
      const hit = await caches.match(abs(f.path));
      if (f.group === 'core') coreHit ||= Boolean(hit);
      else if (!hit) return false;
    }
    return coreHit;
  } catch {
    return false;
  }
}
