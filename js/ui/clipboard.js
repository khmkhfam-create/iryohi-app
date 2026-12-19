// クリップボードへのコピー。拒否された場合は、選択しやすいテキスト表示に切り替える。
import { h, openDialog, toast } from './dom.js';

async function tryCopy(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 下の方法を試す */ }
  // 古い方法（一部のブラウザでのみ動く）
  try {
    const ta = h('textarea', { class: 'visually-hidden', readonly: true, value: text });
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * テキストをコピーする。失敗したら選択用の表示を開く。
 * @param {string} text
 * @param {{label?: string}} [opts] label はトーストや見出しに使う名前
 */
export async function copyText(text, { label = 'テキスト' } = {}) {
  if (await tryCopy(text)) {
    toast(`${label}をコピーしました`);
    return true;
  }
  showText(text, { title: `${label}（コピーできませんでした）`, note: 'コピーが許可されませんでした。下の枠を長押しして「すべてを選択」→「コピー」してください。' });
  return false;
}

/**
 * 読み取り専用のテキスト表示を開く（全選択しやすい）。
 */
export function showText(text, { title = 'テキスト', note = '枠を長押しして「すべてを選択」→「コピー」できます。' } = {}) {
  const ta = h('textarea', {
    class: 'text-view', readonly: true, rows: 12, value: text, 'aria-label': title,
    spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off',
  });
  const selectAll = h('button', {
    type: 'button', class: 'btn', text: 'すべて選択',
    on: { click: () => { ta.focus(); ta.select(); ta.setSelectionRange(0, text.length); } },
  });
  const copyBtn = h('button', {
    type: 'button', class: 'btn btn-primary', text: 'コピーを試す',
    on: { click: async () => { if (await tryCopy(text)) toast('コピーしました'); else toast('コピーできませんでした。手動で選択してください', { type: 'warn' }); } },
  });
  const d = openDialog({ title, body: [h('p', { class: 'hint', text: note }), ta], actions: [selectAll, copyBtn], className: 'dialog-wide' });
  // 開いた直後に全選択しておく
  requestAnimationFrame(() => { ta.focus(); ta.select(); });
  return d;
}
