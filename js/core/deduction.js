// 医療費控除額の目安。DOM に依存しない純粋関数。金額はすべて整数（円）。
//
// 控除額 = 実質の医療費 − min(10 万円, 総所得金額等 × 5%)
//   - 上限 200 万円、マイナスは 0
//   - 総所得金額等が未入力なら 10 万円を差し引く（あくまで目安）

export const BASE_THRESHOLD = 100_000;
export const MAX_DEDUCTION = 2_000_000;

/** 総所得金額等を整数にする。未入力・不正値は null */
function normalizeIncome(income) {
  if (income === null || income === undefined || income === '') return null;
  const n = typeof income === 'number' ? income : Number(String(income).normalize('NFKC').replace(/[,\s円]/g, ''));
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.trunc(n));
}

/**
 * 差し引く額 = min(10 万円, 総所得金額等 × 5%)。
 * 5% は 1 円未満を切り捨てる。浮動小数点を使わずに整数で計算する。
 */
export function deductionThreshold(income) {
  const n = normalizeIncome(income);
  if (n === null) return BASE_THRESHOLD;
  const fivePercent = (n - (n % 20)) / 20; // = floor(n × 5 / 100)
  return Math.min(BASE_THRESHOLD, fivePercent);
}

/**
 * 控除額の目安。
 * @param {{net: number, income?: number|string|null}} p net は補填額を引いた実質の医療費
 * @returns {{threshold: number, incomeProvided: boolean, beforeCap: number, deduction: number, capped: boolean}}
 */
export function estimateDeduction({ net, income }) {
  const threshold = deductionThreshold(income);
  const n = Number.isSafeInteger(net) ? net : 0;
  const beforeCap = Math.max(0, n - threshold);
  const deduction = Math.min(MAX_DEDUCTION, beforeCap);
  return {
    threshold,
    incomeProvided: normalizeIncome(income) !== null,
    beforeCap,
    deduction,
    capped: beforeCap > MAX_DEDUCTION,
  };
}
