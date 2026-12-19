// 日付の解析・判定。DOM に依存しない。
// 日付は 'YYYY-MM-DD' の文字列で保存する（タイムゾーンの影響を受けないため）。

const ERAS = {
  令和: 2018, R: 2018,
  平成: 1988, H: 1988,
};

/** 'YYYY-MM-DD' として正しい日付か */
export function isValidIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return isValidYmd(y, m, d);
}

function isValidYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

function daysInMonth(y, m) {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** 年月日から 'YYYY-MM-DD'。不正なら null */
export function toIsoDate(y, m, d) {
  if (!isValidYmd(y, m, d)) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' から年（数値）。不正なら null */
export function yearOf(iso) {
  return isValidIsoDate(iso) ? Number(iso.slice(0, 4)) : null;
}

/** 医療費控除の対象年（1/1〜12/31）に含まれるか */
export function isInYear(iso, year) {
  return yearOf(iso) === year;
}

/** 端末の現地時刻で今日の 'YYYY-MM-DD' */
export function todayIso(now = new Date()) {
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** 表示用 "2026/01/05" */
export function formatDate(iso) {
  return isValidIsoDate(iso) ? iso.replaceAll('-', '/') : '';
}

/** 表示用 "1/5"（年を省略） */
export function formatMonthDay(iso) {
  if (!isValidIsoDate(iso)) return '';
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

const SEP = '\\s*[年./\\-]\\s*';
const RE_WESTERN = new RegExp(`(?<![0-9])((?:19|20|21)\\d{2})${SEP}(\\d{1,2})${SEP.replace('年', '月')}(\\d{1,2})(?![0-9])`, 'g');
const RE_ERA = new RegExp(`(令和|平成|R|H)\\s*(元|\\d{1,2})${SEP}(\\d{1,2})${SEP.replace('年', '月')}(\\d{1,2})(?![0-9])`, 'gi');

/**
 * 文字列中の日付をすべて取り出す。
 * 西暦（2026/1/5, 2026年1月5日, 2026-01-05）と
 * 和暦（令和8年1月5日, R8.1.5, 令和元年5月1日, H31.4.30）に対応。
 * 2 桁の西暦（26/1/5）は判断できないため扱わない。
 * @param {string} text
 * @returns {{iso: string, index: number, raw: string}[]}
 */
export function findDates(text) {
  const s = String(text ?? '').normalize('NFKC');
  const results = [];
  for (const m of s.matchAll(RE_WESTERN)) {
    const iso = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) results.push({ iso, index: m.index, raw: m[0] });
  }
  for (const m of s.matchAll(RE_ERA)) {
    const era = m[1].length === 1 ? m[1].toUpperCase() : m[1];
    const base = ERAS[era];
    const n = m[2] === '元' ? 1 : Number(m[2]);
    if (!base || n < 1) continue;
    const iso = toIsoDate(base + n, Number(m[3]), Number(m[4]));
    if (iso) results.push({ iso, index: m.index, raw: m[0] });
  }
  return results.sort((a, b) => a.index - b.index);
}

/**
 * 1 つの日付文字列を解析する。見つからない・複数ある場合は null。
 * @param {string} text
 * @returns {string|null}
 */
export function parseDateText(text) {
  const found = findDates(text);
  const unique = [...new Set(found.map((f) => f.iso))];
  return unique.length === 1 ? unique[0] : null;
}

/**
 * 既定の対象年。1〜3 月は確定申告の時期なので前年を選ぶ。
 */
export function defaultTaxYear(now = new Date()) {
  const y = now.getFullYear();
  return now.getMonth() + 1 <= 3 ? y - 1 : y;
}
