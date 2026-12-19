// 重複の検出。DOM に依存しない純粋関数。
// 「同じ日付・同じ病院・同じ金額」を重複の可能性として扱う。
import { toInt } from './money.js';
import { looseKey } from './normalize.js';

function providerKeyOf(entry, providerById) {
  if (entry.providerId && providerById.has(entry.providerId)) return `id:${entry.providerId}`;
  return `name:${looseKey(entry.rawName ?? '')}`;
}

/**
 * 登録しようとしている内容と重複しそうな既存の登録を返す。
 * @param {{id?, date, providerId?, rawName?, amount}} candidate
 * @param {Array} entries 既存の登録
 * @param {Array} providers
 */
export function findDuplicates(candidate, entries, providers) {
  if (!candidate?.date || !toInt(candidate.amount)) return [];
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const key = providerKeyOf(candidate, providerById);
  const amount = toInt(candidate.amount);
  return entries.filter((e) => e.id !== candidate.id
    && e.date === candidate.date
    && toInt(e.amount) === amount
    && providerKeyOf(e, providerById) === key);
}

/**
 * 重複の可能性がある登録の id の集合（一覧の表示用）。
 */
export function duplicateIds(entries, providers) {
  const providerById = new Map(providers.map((p) => [p.id, p]));
  const groups = new Map();
  for (const e of entries) {
    const k = `${e.date}\u0000${toInt(e.amount)}\u0000${providerKeyOf(e, providerById)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e.id);
  }
  const ids = new Set();
  for (const list of groups.values()) if (list.length > 1) list.forEach((id) => ids.add(id));
  return ids;
}
