// ファイル構成の検査：Service Worker のキャッシュ漏れ、外部通信、DOM への依存、CSP。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(join(root, rel)).isDirectory() ? walk(rel) : [rel];
  });
}

const appFiles = [...walk('js'), ...walk('css'), 'index.html', 'manifest.webmanifest', 'sw.js'];

test('Service Worker が JS・CSS・アイコンをすべて事前キャッシュする', () => {
  const sw = read('sw.js');
  const shell = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]);
  for (const f of [...walk('js'), ...walk('css'), ...walk('icons')]) {
    assert.ok(shell.includes(f), `sw.js の APP_SHELL に ${f} がありません`);
  }
  for (const f of shell) {
    if (f === './') continue;
    assert.doesNotThrow(() => statSync(join(root, f)), `APP_SHELL の ${f} が存在しません`);
  }
});

test('Service Worker の OCR キャッシュ名が Tesseract.js のバージョンと一致する', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(read('sw.js').includes(`'iryohi-ocr-${pkg.devDependencies['tesseract.js']}'`));
});

test('アプリのコードに外部の URL（http/https）がない', () => {
  for (const f of appFiles) {
    const text = read(f);
    assert.ok(!/https?:\/\//.test(text), `${f} に外部 URL があります`);
  }
});

test('アナリティクス・外部フォントなどを読み込まない', () => {
  for (const f of appFiles) {
    const text = read(f);
    assert.ok(!/googletagmanager|google-analytics|gtag\(|fonts\.googleapis|@import\s+url/i.test(text), f);
  }
});

test('Content-Security-Policy で通信先を自分のオリジンに制限している', () => {
  const html = read('index.html');
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(csp, 'CSP がありません');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /connect-src 'self'(;|$)/);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'(;|$)/);
  assert.ok(!/unsafe-inline/.test(csp), 'unsafe-inline は使わない');
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), 'インラインスクリプトがあります');
  assert.ok(!/\sstyle="/.test(html), 'インラインスタイルがあります');
});

test('集計などの純粋関数モジュールは DOM・保存領域に依存しない', () => {
  for (const f of walk('js/core')) {
    const code = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\b(document|window|localStorage|indexedDB|navigator)\b/.test(code), `${f} が DOM などに依存しています`);
  }
});

test('写真を保存するコードがない（画像を IndexedDB・localStorage・Cache に入れない）', () => {
  const store = read('js/store.js') + read('js/db.js');
  assert.ok(!/\b(Blob|File|createObjectURL)\b/.test(store), '保存処理が画像を扱っています');
  const sw = read('sw.js');
  assert.ok(!/image\//.test(sw), 'Service Worker が画像を扱っています');
});

test('.gitignore が写真・バックアップ・CSV を除外する', () => {
  const gi = read('.gitignore');
  for (const p of ['*.jpg', '*.jpeg', '*.heic', '*.png', '!icons/*.png', '*.csv', 'iryohi_backup_*.json', 'node_modules/']) {
    assert.ok(gi.split(/\r?\n/).includes(p), `.gitignore に ${p} がありません`);
  }
});

test('vendor/ の OCR ファイルが揃っていて、GitHub の Web アップロード上限（25MB）未満', () => {
  const manifest = JSON.parse(read('vendor/tesseract/manifest.json'));
  assert.ok(manifest.files.some((f) => f.group === 'lang'));
  assert.ok(manifest.files.some((f) => f.group === 'core'));
  for (const f of manifest.files) {
    const size = statSync(join(root, 'vendor/tesseract', f.path)).size;
    assert.equal(size, f.bytes, f.path);
    assert.ok(size < 25 * 1024 * 1024, `${f.path} が 25MB 以上です`);
  }
});
