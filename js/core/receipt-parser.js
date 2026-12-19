// OCR で読んだ文字列から、日付・病院名・金額・区分の候補を取り出す。
// DOM に依存しない純粋関数。
//
// 方針: 推測では埋めない。
//  - ラベル（「領収金額」「発行日」など）の近くにある値だけを採用する
//  - 候補が食い違う場合は空欄にする
//  - 根拠が弱い値は needsCheck に入れて「要確認」と表示する
import { findDates } from './dates.js';
import { parseYen } from './money.js';
import { cleanName } from './normalize.js';

const isWide = (c) => c.charCodeAt(0) > 0x7f;

/**
 * OCR の文字列を行ごとに整える。
 * Tesseract は日本語の文字の間に空白を入れることがあるので、
 * 全角文字どうしの間の空白を詰める。
 */
export function normalizeOcrLines(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .split(/\r?\n/)
    .map((line) => {
      let s = line.replace(/[ \t\u3000]+/g, ' ').trim();
      // 「山 田 ク リ ニ ッ ク」のように 1 文字ずつ空いている行だけ、全角文字の間の空白を詰める
      const tokens = s.split(' ');
      const singles = tokens.filter((t) => t.length === 1 && isWide(t)).length;
      if (tokens.length >= 3 && singles / tokens.length >= 0.5) {
        s = s.replace(/(\S) (?=\S)/g, (m, a, offset, whole) => {
          const b = whole[offset + 2];
          return isWide(a) && b && isWide(b) ? a : m;
        });
      }
      // 数字の区切りの間の空白（"1, 234" → "1,234"）
      s = s.replace(/(\d)\s*([,.])\s*(?=\d{3}(?!\d))/g, '$1$2');
      return s;
    })
    .filter((s) => s.length > 0);
}

// ── 日付 ─────────────────────────────────────────────
const DATE_LABELS_STRONG = /(領収日|発行|支払日|お支払日|お支払い日|入金日|精算日|領収年月日)/;
const DATE_LABELS_WEAK = /(受診日|診療日|調剤日|来院日|診察日|受付日|日付)/;

function pickDate(lines) {
  const strong = [];
  const weak = [];
  const all = [];
  lines.forEach((line, i) => {
    const dates = findDates(line);
    if (!dates.length) return;
    const label = line + ' ' + (lines[i - 1] ?? '');
    const isPeriod = /[~〜～-]/.test(line) && dates.length >= 2; // 診療期間
    for (const d of dates) {
      all.push(d.iso);
      if (!isPeriod && DATE_LABELS_STRONG.test(line)) strong.push(d.iso);
      else if (!isPeriod && DATE_LABELS_WEAK.test(label)) weak.push(d.iso);
    }
  });
  const uniq = (a) => [...new Set(a)];
  if (uniq(strong).length === 1) return { value: strong[0], sure: true };
  if (uniq(strong).length > 1) return { value: '', sure: false };
  if (uniq(weak).length === 1) return { value: weak[0], sure: true };
  if (uniq(weak).length > 1) return { value: '', sure: false };
  // ラベルはないが日付が 1 種類だけ → 入れるが要確認
  if (uniq(all).length === 1) return { value: all[0], sure: false };
  return { value: '', sure: false };
}

// ── 金額 ─────────────────────────────────────────────
// 上ほど優先。同じ段で値が食い違えば空欄にする。
const AMOUNT_TIERS = [
  { re: /(今回)?領収(金)?額|領収合計|領収金/, sure: true },
  { re: /お?支払(い)?(金)?額|お支払(い)?合計|ご?請求(金)?額|今回請求額/, sure: true },
  { re: /合計|総額|計(?!算)/, sure: false },
];
// 金額ではない行（点数・負担割合・預り金・お釣りなど）
const AMOUNT_EXCLUDE = /点数|点(?![a-z])|負担割合|割合|%|お?預(か)?り|お釣|釣銭|おつり|保険点|前回|未収|残高|電話|TEL|FAX|〒|ポイント/i;

/** 行の中の金額らしい数値を取り出す（ラベルより後ろにあるもの） */
function amountsInLine(line, fromIndex = 0) {
  const part = line.slice(fromIndex);
  const out = [];
  for (const m of part.matchAll(/(?:[¥\\]\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?!\d)\s*(円)?/g)) {
    const raw = m[1];
    const yen = parseYen(raw);
    if (yen === null) continue;
    // 年号や日付の一部・極端な値は除外
    if (/^\d{4}$/.test(raw) && !m[2] && !/[¥\\]/.test(m[0]) && Number(raw) >= 1900 && Number(raw) <= 2199) continue;
    if (yen <= 0 || yen > 99_999_999) continue;
    out.push(yen);
  }
  return out;
}

function pickAmount(lines) {
  for (const tier of AMOUNT_TIERS) {
    const found = [];
    lines.forEach((line, i) => {
      const m = line.match(tier.re);
      if (!m || AMOUNT_EXCLUDE.test(line)) return;
      let values = amountsInLine(line, m.index + m[0].length);
      // ラベルだけの行なら次の行の値を見る
      if (!values.length && lines[i + 1] && !AMOUNT_EXCLUDE.test(lines[i + 1])) {
        const next = lines[i + 1];
        if (!/[^\d,¥\\円\s]/.test(next)) values = amountsInLine(next);
      }
      if (values.length) found.push(values[values.length - 1]);
    });
    const uniq = [...new Set(found)];
    if (uniq.length === 1) return { value: uniq[0], sure: tier.sure };
    if (uniq.length > 1) return { value: null, sure: false };
  }
  return { value: null, sure: false };
}

// ── 病院・薬局名 ───────────────────────────────────────
const FACILITY_RE = /(病院|医院|クリニック|診療所|歯科|眼科|皮膚科|耳鼻|内科|外科|小児科|婦人科|整形|薬局|ドラッグ|調剤|接骨院|整骨院|治療院|鍼灸|医療センター|メディカル)/;
const NAME_EXCLUDE = /様|殿|電話|TEL|FAX|〒|住所|所在地|http|www|@|処方|発行医療機関|保険医氏名|医師|患者|氏名|負担|点|料|円|¥|合計|請求|金額|ありがとう|お大事|登録番号|番号|No\.|保険者|公費|日数|診療科|外来|入院/i;
const NAME_LABEL = /^(保険)?(医療機関|病院|薬局|店舗|店)(名|名称)?\s*[:：]?\s*|^名称\s*[:：]?\s*/;
const DOC_TITLE = /(診療費|調剤|医療費)?(領収(書|証)|明細(書)?)/g;

function cleanProviderLine(line) {
  let s = line.replace(DOC_TITLE, ' ').trim().replace(NAME_LABEL, '');
  // 電話番号などの後ろを切る
  s = s.replace(/\s*(TEL|電話|☎|FAX).*$/i, '');
  s = s.replace(/\s*\d{2,4}-\d{2,4}-\d{3,4}.*$/, '');
  return cleanName(s);
}

function pickProvider(lines) {
  const candidates = [];
  for (const line of lines) {
    if (!FACILITY_RE.test(line) || NAME_EXCLUDE.test(line) || findDates(line).length) continue;
    const name = cleanProviderLine(line);
    const digits = (name.match(/\d/g) ?? []).length;
    if (name.length < 3 || name.length > 40 || digits > name.length / 3) continue;
    if (!candidates.some((c) => c.replace(/\s/g, '') === name.replace(/\s/g, ''))) candidates.push(name);
  }
  if (candidates.length === 1) return { value: candidates[0], sure: true, candidates };
  return { value: '', sure: false, candidates: candidates.slice(0, 5) };
}

// ── 区分 ─────────────────────────────────────────────
function pickCategory(providerName, text) {
  if (providerName) {
    if (/薬局|ドラッグ|薬店|調剤/.test(providerName)) return { value: 'medicine', sure: true };
    if (/病院|医院|クリニック|診療所|科|接骨院|整骨院|治療院|鍼灸|医療センター/.test(providerName)) return { value: 'treatment', sure: true };
  }
  const medicine = /調剤基本料|調剤料|薬剤服用|薬学管理料|調剤技術料|薬剤料/.test(text);
  const treatment = /初診|再診|診察料|検査料|処置料|手術料|入院料/.test(text);
  if (medicine && !treatment) return { value: 'medicine', sure: false };
  if (treatment && !medicine) return { value: 'treatment', sure: false };
  return { value: '', sure: false };
}

/**
 * OCR の文字列からレシートの項目を取り出す。
 * @param {string} text
 * @returns {{date: string, providerName: string, providerCandidates: string[], amount: number|null,
 *   category: ''|'treatment'|'medicine', needsCheck: string[]}}
 */
export function parseReceiptText(text) {
  const lines = normalizeOcrLines(text);
  const joined = lines.join('\n');
  const date = pickDate(lines);
  const amount = pickAmount(lines);
  const provider = pickProvider(lines);
  const category = pickCategory(provider.value, joined);

  const needsCheck = [];
  if (!date.value || !date.sure) needsCheck.push('date');
  if (!provider.value || !provider.sure) needsCheck.push('provider');
  if (amount.value === null || !amount.sure) needsCheck.push('amount');
  if (!category.value || !category.sure) needsCheck.push('category');

  return {
    date: date.value,
    providerName: provider.value,
    providerCandidates: provider.candidates,
    amount: amount.value,
    category: category.value,
    needsCheck,
  };
}
