// node_modules から、ブラウザで使う Tesseract.js 一式を vendor/tesseract/ にコピーする。
// 使い方: npm install --ignore-scripts && npm run vendor
//
// - CDN に取りに行かないよう、本体・Worker・WASM コア・日本語データをすべて自分のオリジンに置く
// - WASM コアは LSTM 専用の 3 種類（relaxed SIMD / SIMD / なし）だけを置く。端末に合うものを Worker が選ぶ
// - 日本語データは 4.0.0_best_int（約 2MB、速度と精度のバランスが良い）
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (p) => join(root, 'node_modules', p);
const out = join(root, 'vendor', 'tesseract');

const pkg = (name) => JSON.parse(readFileSync(nm(`${name}/package.json`), 'utf8'));
const tjs = pkg('tesseract.js');
const core = pkg('tesseract.js-core');
const jpn = pkg('@tesseract.js-data/jpn');

const expected = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies;
for (const [name, info] of [['tesseract.js', tjs], ['tesseract.js-core', core], ['@tesseract.js-data/jpn', jpn]]) {
  if (expected[name] !== info.version) {
    throw new Error(`${name} のバージョンが package.json (${expected[name]}) と違います: ${info.version}`);
  }
}

rmSync(out, { recursive: true, force: true });
for (const d of ['', 'core', 'lang', 'licenses']) mkdirSync(join(out, d), { recursive: true });

/** ソースマップの参照を取り除いてコピー（存在しない .map を取りに行かないように） */
function copyJs(src, dest) {
  const text = readFileSync(src, 'utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n');
  writeFileSync(dest, text);
}

const files = [];
const add = (path, group) => files.push({ path, group, bytes: statSync(join(out, path)).size });

copyJs(nm('tesseract.js/dist/tesseract.esm.min.js'), join(out, 'tesseract.esm.min.js'));
add('tesseract.esm.min.js', 'main');
copyJs(nm('tesseract.js/dist/worker.min.js'), join(out, 'worker.min.js'));
add('worker.min.js', 'main');

for (const f of ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
  copyFileSync(nm(`tesseract.js-core/${f}`), join(out, 'core', f));
  add(`core/${f}`, 'core');
}

copyFileSync(nm('@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz'), join(out, 'lang', 'jpn.traineddata.gz'));
add('lang/jpn.traineddata.gz', 'lang');

copyFileSync(nm('tesseract.js/LICENSE.md'), join(out, 'licenses', 'tesseract.js-LICENSE.md'));
copyFileSync(nm('tesseract.js-core/LICENSE'), join(out, 'licenses', 'tesseract.js-core-LICENSE.txt'));
writeFileSync(join(out, 'licenses', 'README.txt'), [
  `tesseract.js ${tjs.version} (Apache-2.0) https://github.com/naptha/tesseract.js`,
  `tesseract.js-core ${core.version} (Apache-2.0) https://github.com/naptha/tesseract.js-core`,
  `@tesseract.js-data/jpn ${jpn.version} (package: ${jpn.license}; traineddata from tesseract-ocr/tessdata_best, Apache-2.0)`,
  '',
].join('\n'));

const manifest = {
  tesseract: tjs.version,
  core: core.version,
  jpn: jpn.version,
  files,
};
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// Service Worker のキャッシュ名と Tesseract.js のバージョンが合っているか確認する
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
if (!sw.includes(`iryohi-ocr-${tjs.version}`)) {
  console.warn(`注意: sw.js の OCR_CACHE を 'iryohi-ocr-${tjs.version}' に更新してください`);
}

const total = files.reduce((s, f) => s + f.bytes, 0);
for (const f of files) console.log(`${(f.bytes / 1024 / 1024).toFixed(2).padStart(6)} MB  vendor/tesseract/${f.path}`);
console.log(`合計 ${(total / 1024 / 1024).toFixed(1)} MB（1 ファイルの最大 ${(Math.max(...files.map((f) => f.bytes)) / 1024 / 1024).toFixed(1)} MB）`);
