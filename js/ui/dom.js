// DOM のユーティリティ。利用者の入力や OCR の文字は必ず textContent で入れる（innerHTML は使わない）。

/**
 * 要素を作る。
 * @param {string} tag
 * @param {Record<string, any>} [attrs] class, text, on:{event:fn}, dataset, その他の属性
 * @param {...(Node|string|null|false|Array)} children
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'value') value = v;
    else if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  if (value !== undefined) el.value = value;
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : String(c));
  }
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

let uid = 0;
export function uniqueId(prefix = 'id') {
  uid += 1;
  return `${prefix}-${uid}`;
}

// ── トースト（画面下の短いお知らせ） ─────────────────────
// ダイアログ（最前面に表示される）が開いているときは、その中に出さないと隠れてしまう。
let toastTimer = null;
let floating = null;
export function toast(message, { type = 'info', duration = 3000 } = {}) {
  const base = document.getElementById('toast');
  if (!base) return;
  clearTimeout(toastTimer);
  floating?.remove();
  floating = null;
  base.hidden = true;
  const openDialogs = document.querySelectorAll('dialog[open]');
  const host = openDialogs[openDialogs.length - 1];
  let el = base;
  if (host) {
    floating = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    host.append(floating);
    el = floating;
  }
  el.textContent = message;
  el.dataset.type = type;
  el.hidden = false;
  toastTimer = setTimeout(() => {
    base.hidden = true;
    floating?.remove();
    floating = null;
  }, duration);
}

// ── 重なる画面（ダイアログ・設定画面）と「戻る」 ─────────────
// Android の「戻る」で一番上の画面だけを閉じられるよう、層が開いている間は
// 履歴に目印（sentinel）を 1 つだけ置く。history.back() は呼ばない
// （直後に次のダイアログを開くと履歴操作が競合するため）。
const layerStack = [];
const isSentinel = () => history.state?.iryohiLayer === true;
const ensureSentinel = () => { if (!isSentinel()) history.pushState({ iryohiLayer: true }, ''); };

window.addEventListener('popstate', () => {
  const top = layerStack[layerStack.length - 1];
  if (!top) return;
  top.close('back');
  if (layerStack.length) ensureSentinel();
});

/**
 * 「戻る」で閉じられる層を登録する。
 * @param {{close: (reason: string) => void}} layer
 * @returns {() => void} 層を外すときに呼ぶ関数（close の中から呼ぶ）
 */
export function pushLayer(layer) {
  layerStack.push(layer);
  ensureSentinel();
  return () => {
    const i = layerStack.indexOf(layer);
    if (i !== -1) layerStack.splice(i, 1);
  };
}

/**
 * モーダルダイアログを開く。閉じると DOM から取り除き、onClose を呼ぶ。
 * @param {{title: string, body: Node|Node[], actions?: Node[], className?: string, onClose?: (reason: string) => void}} opts
 * @returns {{dialog: HTMLDialogElement, close: (reason?: string) => void}}
 */
export function openDialog({ title, body, actions = [], className = '', onClose }) {
  const titleId = uniqueId('dlg-title');
  const dialog = h('dialog', { class: ['dialog', className], 'aria-labelledby': titleId });
  const closeBtn = h('button', { type: 'button', class: 'icon-btn dialog-close', 'aria-label': '閉じる', text: '×' });
  const header = h('header', { class: 'dialog-header' }, h('h2', { id: titleId, text: title }), closeBtn);
  const content = h('div', { class: 'dialog-body' }, body);
  const footer = actions.length ? h('footer', { class: 'dialog-footer' }, actions) : null;
  dialog.append(header, content, footer ?? '');
  document.body.append(dialog);

  let closed = false;
  let release = () => {};
  const handle = {
    dialog,
    close(reason = 'close') {
      if (closed) return;
      closed = true;
      release();
      if (dialog.open) dialog.close();
      dialog.remove();
      onClose?.(reason);
    },
  };
  closeBtn.addEventListener('click', () => handle.close('cancel'));
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); handle.close('cancel'); });

  release = pushLayer(handle);
  dialog.showModal();
  return handle;
}

/**
 * 確認ダイアログ。
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, message, okLabel = 'OK', cancelLabel = 'キャンセル', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const ok = h('button', { type: 'button', class: ['btn', danger ? 'btn-danger' : 'btn-primary'], text: okLabel });
    const cancel = h('button', { type: 'button', class: 'btn', text: cancelLabel });
    const messages = (Array.isArray(message) ? message : [message]).map((m) => (m instanceof Node ? m : h('p', { text: m })));
    const d = openDialog({ title, body: messages, actions: [cancel, ok], onClose: () => resolve(result) });
    ok.addEventListener('click', () => { result = true; d.close('ok'); });
    cancel.addEventListener('click', () => d.close('cancel'));
    cancel.focus();
  });
}

/** 文字列からファイルを作ってダウンロードする。失敗したら false */
export function downloadText(filename, text, mime) {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename, class: 'visually-hidden' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  } catch {
    return false;
  }
}
