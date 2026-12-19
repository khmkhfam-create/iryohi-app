// 集計。DOM に依存しない純粋関数。金額はすべて整数（円）。
import { toInt } from './money.js';
import { isInYear } from './dates.js';

/** 区分（国税庁「医療費控除の明細書」の区分に対応） */
export const CATEGORIES = Object.freeze({
  treatment: '診療・治療',
  medicine: '医薬品購入',
  other: 'その他の医療費',
});
export const CATEGORY_KEYS = Object.freeze(['treatment', 'medicine', 'other']);

export function categoryLabel(key) {
  return CATEGORIES[key] ?? '要確認';
}

export const UNKNOWN_PERSON = '（未設定）';
export const UNKNOWN_PROVIDER = '（病院名なし）';

/** 指定年（1/1〜12/31、支払日で判定）の登録だけを返す */
export function filterByYear(entries, year) {
  return entries.filter((e) => isInYear(e.date, year));
}

/** 補填額は支払額を上限にする（超えた分は他の医療費から引かない） */
export function effectiveReimbursement(amount, reimbursed) {
  const a = Math.max(0, toInt(amount));
  const r = Math.max(0, toInt(reimbursed));
  return Math.min(a, r);
}

function compareEntries(a, b) {
  return (a.date ?? '').localeCompare(b.date ?? '') || (a.createdAt ?? 0) - (b.createdAt ?? 0);
}

function personOrder(people) {
  const order = new Map();
  people.forEach((p, i) => order.set(p.id, Number.isFinite(p.sort) ? p.sort : i));
  return order;
}

/**
 * 「医療費控除の明細書」の行を作る。
 * 同じ「人・病院・区分」は 1 行にまとめる。
 * 補填額は行ごとに支払額を上限とする。
 * @returns {Array<{personId, providerId, category, personName, providerName, categoryLabel,
 *   amount, reimbursedInput, reimbursed, net, count, capped: boolean}>}
 */
export function buildStatementRows(entries, people, providers, year) {
  const personById = new Map(people.map((p) => [p.id, p]));
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const order = personOrder(people);
  const groups = new Map();

  for (const e of filterByYear(entries, year)) {
    const key = `${e.personId}\u0000${e.providerId}\u0000${e.category}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        personId: e.personId,
        providerId: e.providerId,
        category: e.category,
        personName: personById.get(e.personId)?.name ?? UNKNOWN_PERSON,
        providerName: providerById.get(e.providerId)?.name ?? (e.rawName || UNKNOWN_PROVIDER),
        categoryLabel: categoryLabel(e.category),
        amount: 0,
        reimbursedInput: 0,
        count: 0,
      };
      groups.set(key, g);
    }
    g.amount += Math.max(0, toInt(e.amount));
    g.reimbursedInput += Math.max(0, toInt(e.reimbursed));
    g.count += 1;
  }

  const rows = [...groups.values()].map((g) => {
    const reimbursed = effectiveReimbursement(g.amount, g.reimbursedInput);
    return { ...g, reimbursed, net: g.amount - reimbursed, capped: g.reimbursedInput > g.amount };
  });

  const catOrder = (c) => {
    const i = CATEGORY_KEYS.indexOf(c);
    return i === -1 ? 99 : i;
  };
  return rows.sort((a, b) =>
    (order.get(a.personId) ?? 1e9) - (order.get(b.personId) ?? 1e9)
    || a.personName.localeCompare(b.personName, 'ja')
    || a.providerName.localeCompare(b.providerName, 'ja')
    || catOrder(a.category) - catOrder(b.category));
}

/**
 * 年の合計。
 * @returns {{amount, reimbursedInput, reimbursed, net, count, rowCount}}
 */
export function summarizeRows(rows) {
  let amount = 0;
  let reimbursedInput = 0;
  let reimbursed = 0;
  let count = 0;
  for (const r of rows) {
    amount += r.amount;
    reimbursedInput += r.reimbursedInput;
    reimbursed += r.reimbursed;
    count += r.count;
  }
  return { amount, reimbursedInput, reimbursed, net: amount - reimbursed, count, rowCount: rows.length };
}

/**
 * 「人 → 病院 → 明細」の階層を作る（一覧のアコーディオン用）。
 * 小計の補填額は、明細書の行（人・病院・区分）ごとに上限をかけた値を合計する。
 */
export function buildTree(entries, people, providers, year) {
  const personById = new Map(people.map((p) => [p.id, p]));
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const order = personOrder(people);
  const rows = buildStatementRows(entries, people, providers, year);
  const persons = new Map();

  for (const e of filterByYear(entries, year)) {
    let pn = persons.get(e.personId);
    if (!pn) {
      pn = {
        personId: e.personId,
        name: personById.get(e.personId)?.name ?? UNKNOWN_PERSON,
        providers: new Map(),
      };
      persons.set(e.personId, pn);
    }
    let pv = pn.providers.get(e.providerId);
    if (!pv) {
      pv = {
        providerId: e.providerId,
        name: providerById.get(e.providerId)?.name ?? (e.rawName || UNKNOWN_PROVIDER),
        entries: [],
      };
      pn.providers.set(e.providerId, pv);
    }
    pv.entries.push(e);
  }

  const totalsFor = (filter) => summarizeRows(rows.filter(filter));

  return [...persons.values()]
    .map((pn) => {
      const providersList = [...pn.providers.values()].map((pv) => ({
        ...pv,
        entries: pv.entries.sort(compareEntries),
        ...totalsFor((r) => r.personId === pn.personId && r.providerId === pv.providerId),
      })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ja'));
      return {
        personId: pn.personId,
        name: pn.name,
        providers: providersList,
        ...totalsFor((r) => r.personId === pn.personId),
      };
    })
    .sort((a, b) => (order.get(a.personId) ?? 1e9) - (order.get(b.personId) ?? 1e9) || a.name.localeCompare(b.name, 'ja'));
}

/** 登録がある年の一覧（新しい順） */
export function yearsWithEntries(entries) {
  const years = new Set();
  for (const e of entries) {
    const y = Number(String(e.date ?? '').slice(0, 4));
    if (Number.isInteger(y) && y > 1900) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
}
