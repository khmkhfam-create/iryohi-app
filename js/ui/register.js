// 「登録」タブ：写真の読み取り、手入力、交通費、最近の登録。
import { state } from '../store.js';
import { h, clear, toast, confirmDialog } from './dom.js';
import { openEntryEditor } from './entry-editor.js';
import { recognizeImage, terminateOcr, isOcrCached } from '../ocr.js';
import { parseReceiptText } from '../core/receipt-parser.js';
import { formatYen } from '../core/money.js';
import { formatDate } from '../core/dates.js';
import { categoryLabel } from '../core/aggregate.js';

let busy = false;
let cancelRequested = false;
const progress = { el: null, label: null, bar: null, count: null };

/**
 * 選ばれた写真を 1 枚ずつ読み取り、確認画面を開く。
 * 写真（File）は確認画面を閉じた時点で参照を捨てる。
 * @param {File[]} files
 */
async function processFiles(files) {
  if (busy) { toast('読み取り中です。終わるまでお待ちください', { type: 'warn' }); return; }
  const queue = files.filter((f) => f.type.startsWith('image/') || f.type === '');
  if (!queue.length) return;
  busy = true;
  cancelRequested = false;
  const total = queue.length;
  progress.el.hidden = false;

  let cached = true;
  try { cached = await isOcrCached(); } catch { /* 判定できなくても続ける */ }
  progress.count.textContent = cached ? '' : '初回は文字認識用のデータ（約 6MB）を読み込みます。Wi-Fi での利用をおすすめします。';

  try {
    for (let i = 0; i < total && !cancelRequested; i++) {
      let file = queue[i];
      queue[i] = null; // 配列からも参照を外す
      progress.label.textContent = `${i + 1}/${total} 枚目を読み取り中…`;
      progress.bar.value = 0;

      let text = '';
      let error = null;
      try {
        text = await recognizeImage(file, ({ label, progress: p }) => {
          progress.label.textContent = `${i + 1}/${total} 枚目: ${label}`;
          progress.bar.value = p;
        });
      } catch (err) {
        error = err?.message || String(err) || '不明なエラー';
      }
      if (cancelRequested) { file = null; break; }

      const result = error ? null : parseReceiptText(text);
      progress.label.textContent = `${i + 1}/${total} 枚目の確認中`;
      progress.bar.value = 1;
      const outcome = await openEntryEditor({ ocr: { file, result, text, error }, queue: { index: i + 1, total } });
      file = null; // 確認画面を閉じたので画像の参照を捨てる

      if (outcome === 'cancelled' && i + 1 < total) {
        const goOn = await confirmDialog({
          title: '読み取りを続けますか？',
          message: `残り ${total - i - 1} 枚あります。`,
          okLabel: '続ける',
          cancelLabel: 'やめる',
        });
        if (!goOn) break;
      }
    }
  } finally {
    queue.length = 0;
    busy = false;
    progress.el.hidden = true;
    await terminateOcr(); // メモリを解放する
  }
}

function fileButton({ label, icon, capture, multiple, primary }) {
  const input = h('input', {
    type: 'file', accept: 'image/*', 'aria-label': label,
    capture: capture ? 'environment' : null, multiple: multiple || null,
  });
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = ''; // 選択した写真の参照を input に残さない
    processFiles(files);
  });
  return h('label', { class: ['btn', 'btn-big', 'btn-block', 'file-btn', primary && 'btn-primary'] },
    h('span', { 'aria-hidden': 'true', text: icon }), h('span', { text: label }), input);
}

export function renderRegister(root) {
  clear(root);
  const cancelBtn = h('button', {
    type: 'button', class: 'btn btn-small', text: '読み取りをやめる',
    on: { click: async () => { cancelRequested = true; await terminateOcr(); toast('読み取りをやめました'); } },
  });
  progress.label = h('p', { text: '' });
  progress.bar = h('progress', { max: 1, value: 0, 'aria-label': '読み取りの進み具合' });
  progress.count = h('p', { class: 'hint', text: '' });
  progress.el = h('div', { class: 'card progress-card', role: 'status', 'aria-live': 'polite', hidden: !busy },
    progress.label, progress.bar, progress.count, cancelBtn);

  const recent = [...state.data.entries].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 5);
  const providerName = (id, raw) => state.data.providers.find((p) => p.id === id)?.name ?? raw ?? '';
  const personName = (id) => state.data.people.find((p) => p.id === id)?.name ?? '（未設定）';

  root.append(
    h('h1', { class: 'visually-hidden', text: '登録' }),
    h('div', { class: 'notice notice-warn' }, h('ul', {},
      h('li', { text: '領収書は申告期限から5年間、自宅などで保管してください。' }),
      h('li', { text: '保険証の番号などが写る場合は隠して撮影してください。' }),
    )),
    h('div', { class: 'stack card' },
      h('h2', { text: '領収書を登録' }),
      fileButton({ label: 'カメラで撮影', icon: '📷', capture: true, primary: true }),
      fileButton({ label: '写真を選ぶ（複数可）', icon: '🖼', multiple: true }),
      h('button', {
        type: 'button', class: 'btn btn-big btn-block',
        on: { click: () => openEntryEditor({ kind: 'receipt' }) },
      }, h('span', { 'aria-hidden': 'true', text: '✍' }), h('span', { text: '手入力で登録' })),
      h('button', {
        type: 'button', class: 'btn btn-big btn-block',
        on: { click: () => openEntryEditor({ kind: 'transport' }) },
      }, h('span', { 'aria-hidden': 'true', text: '🚃' }), h('span', { text: '交通費（電車・バス）を登録' })),
      h('p', { class: 'hint', text: '写真はこの端末の中で文字を読み取るためだけに使います。保存も送信もしません。読み取り結果は必ず目で確認してください。' }),
    ),
    progress.el,
    h('section', { class: 'card', 'aria-labelledby': 'recent-title' },
      h('h2', { id: 'recent-title', text: '最近の登録' }),
      recent.length
        ? h('ul', { class: 'entry-list' }, recent.map((e) => h('li', {}, h('button', {
          type: 'button', class: 'entry-row', on: { click: () => openEntryEditor({ entry: e }) },
          'aria-label': `${formatDate(e.date)} ${personName(e.personId)} ${providerName(e.providerId, e.rawName)} ${formatYen(e.amount)}円 を編集`,
        },
        h('span', { class: 'entry-date', text: formatDate(e.date).slice(5) }),
        h('span', { class: 'entry-main' },
          h('span', { class: 'entry-title', text: providerName(e.providerId, e.rawName) }),
          h('span', { class: 'entry-sub', text: `${personName(e.personId)}・${e.kind === 'transport' ? '交通費' : categoryLabel(e.category)}` })),
        h('span', { class: 'entry-amount', text: `${formatYen(e.amount)}円` })))))
        : h('p', { class: 'hint', text: 'まだ登録がありません。上のボタンから登録してください。' }),
    ),
  );
}
