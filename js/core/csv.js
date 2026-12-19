// CSV の生成。DOM に依存しない純粋関数。
// Excel で文字化けしないよう UTF-8 BOM を付け、改行は CRLF にする。
import { formatDate } from './dates.js';
import { categoryLabel } from './aggregate.js';
import { toInt } from './money.js';

export const BOM = '\uFEFF';

/**
 * 1 つの値を CSV のフィールドにする。
 * - カンマ・改行・ダブルクォート・前後の空白を含む場合は "..." で囲み、" は "" にする
 * - 文字列が = + - @ やタブで始まる場合は、表計算ソフトで数式として
 *   実行されないよう先頭に ' を付ける（数値型はそのまま）
 * @param {unknown} value
 */
export function escapeCsvField(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * 2 次元配列を CSV 文字列にする。
 * @param {unknown[][]} rows
 * @param {{bom?: boolean}} [opts]
 */
export function toCsv(rows, { bom = true } = {}) {
  const body = rows.map((r) => r.map(escapeCsvField).join(',')).join('\r\n');
  return (bom ? BOM : '') + body + '\r\n';
}

export const STATEMENT_HEADER = [
  '医療を受けた人',
  '病院・薬局などの名称',
  '医療費の区分',
  '支払った医療費の額',
  '左のうち補填される金額',
];

/**
 * 明細書形式の CSV（buildStatementRows の結果から作る）
 * 補填される金額は、行ごとに支払額を上限にした値を出力する。
 */
export function statementCsv(rows) {
  return toCsv([
    STATEMENT_HEADER,
    ...rows.map((r) => [r.personName, r.providerName, r.categoryLabel, r.amount, r.reimbursed]),
  ]);
}

export const DETAIL_HEADER = [
  '支払日', '医療を受けた人', '病院・薬局などの名称', '医療費の区分', '種類',
  '支払った医療費の額', '補填される金額', '交通の区間', 'メモ', '保管メモ',
];

/**
 * 日付つきの詳細 CSV
 * @param {Array} entries 対象年に絞り込み済みの登録
 */
export function detailCsv(entries, people, providers) {
  const personById = new Map(people.map((p) => [p.id, p]));
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const sorted = [...entries].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.createdAt ?? 0) - (b.createdAt ?? 0));
  return toCsv([
    DETAIL_HEADER,
    ...sorted.map((e) => [
      formatDate(e.date),
      personById.get(e.personId)?.name ?? '',
      providerById.get(e.providerId)?.name ?? e.rawName ?? '',
      categoryLabel(e.category),
      e.kind === 'transport' ? '交通費' : '領収書',
      toInt(e.amount),
      toInt(e.reimbursed),
      e.route ?? '',
      e.memo ?? '',
      e.storageMemo ?? '',
    ]),
  ]);
}
