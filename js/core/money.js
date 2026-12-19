// 金額（円）を整数で扱うための関数群。DOM に依存しない。
// 浮動小数点の計算は使わず、すべて整数の加減算で処理する。

const MAX_YEN = 999_999_999_999; // 安全な整数範囲に十分収まる上限

/**
 * 文字列や数値を整数の円に変換する。
 * "1,234" "￥1,234" "1234円" "１２３４" などを受け付ける。
 * 小数・負数・空文字・不正な値は null を返す。
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseYen(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 && value <= MAX_YEN ? value : null;
  }
  let s = String(value).normalize('NFKC').trim();
  if (s === '') return null;
  s = s.replace(/^[¥\\]\s*/, '').replace(/\s*円$/, '').replace(/[,\s]/g, '');
  if (!/^\d+$/.test(s)) return null;
  s = s.replace(/^0+(?=\d)/, '');
  if (s.length > 12) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= MAX_YEN ? n : null;
}

/**
 * 整数の円を 3 桁区切りの文字列にする（"12,345"）。
 * @param {number} n
 */
export function formatYen(n) {
  const v = toInt(n);
  const sign = v < 0 ? '-' : '';
  const digits = String(Math.abs(v));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "12,345円" 形式 */
export function formatYenWithUnit(n) {
  return `${formatYen(n)}円`;
}

/**
 * 不正値を 0 にした整数を返す（集計用）。
 * @param {unknown} n
 */
export function toInt(n) {
  if (typeof n === 'number' && Number.isSafeInteger(n)) return n;
  const parsed = parseYen(n);
  return parsed === null ? 0 : parsed;
}

/** 整数配列の合計 */
export function sumYen(values) {
  let total = 0;
  for (const v of values) total += toInt(v);
  return total;
}
