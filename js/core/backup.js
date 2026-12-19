// バックアップ（JSON）の書き出し・読み込み・統合。DOM に依存しない純粋関数。
import { parseYen } from './money.js';
import { isValidIsoDate } from './dates.js';
import { CATEGORY_KEYS } from './aggregate.js';
import { cleanName, looseKey, resolveProvider, addAlias } from './normalize.js';

export const BACKUP_FORMAT = 'iryohi-backup';
export const BACKUP_VERSION = 1;

const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const strArray = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x))] : []);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

/** 既定の設定 */
export function defaultSettings() {
  return { lastPersonId: '', incomeByYear: {}, selectedYear: null };
}

function sanitizeSettings(s) {
  const out = defaultSettings();
  if (!s || typeof s !== 'object') return out;
  out.lastPersonId = str(s.lastPersonId, 100);
  if (Number.isInteger(s.selectedYear)) out.selectedYear = s.selectedYear;
  if (s.incomeByYear && typeof s.incomeByYear === 'object') {
    for (const [y, v] of Object.entries(s.incomeByYear)) {
      const yen = parseYen(v);
      if (/^\d{4}$/.test(y) && yen !== null) out.incomeByYear[y] = yen;
    }
  }
  return out;
}

/**
 * バックアップ用のオブジェクトを作る。
 * @param {{people, providers, entries, settings}} state
 * @param {Date} now
 */
export function createBackup(state, now = new Date()) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    people: state.people,
    providers: state.providers,
    entries: state.entries,
    settings: { incomeByYear: state.settings?.incomeByYear ?? {} },
  };
}

/** バックアップの JSON 文字列 */
export function serializeBackup(state, now = new Date()) {
  return JSON.stringify(createBackup(state, now), null, 1);
}

function sanitizePerson(p, i) {
  if (!p || typeof p !== 'object') return null;
  const id = str(p.id, 100);
  const name = cleanName(str(p.name, 100));
  if (!id || !name) return null;
  return { id, name, sort: num(p.sort, i) };
}

function sanitizeProvider(p) {
  if (!p || typeof p !== 'object') return null;
  const id = str(p.id, 100);
  const name = cleanName(str(p.name, 200));
  if (!id || !name) return null;
  return { id, name, aliases: strArray(p.aliases).map(cleanName), notSameAs: strArray(p.notSameAs) };
}

function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const id = str(e.id, 100);
  const amount = parseYen(e.amount);
  if (!id || !isValidIsoDate(e.date) || amount === null) return null;
  const reimbursed = parseYen(e.reimbursed ?? 0);
  return {
    id,
    kind: e.kind === 'transport' ? 'transport' : 'receipt',
    date: e.date,
    personId: str(e.personId, 100),
    providerId: str(e.providerId, 100),
    rawName: cleanName(str(e.rawName, 200)),
    category: CATEGORY_KEYS.includes(e.category) ? e.category : '',
    amount,
    reimbursed: reimbursed ?? 0,
    route: str(e.route, 200),
    memo: str(e.memo, 1000),
    storageMemo: str(e.storageMemo, 500),
    createdAt: num(e.createdAt, 0),
    updatedAt: num(e.updatedAt, num(e.createdAt, 0)),
  };
}

/**
 * 貼り付けられたテキストを解析する。
 * @param {string} text
 * @returns {{ok: true, data: {people, providers, entries, settings}, counts: {people, providers, entries}, skipped: number, exportedAt: string}
 *          | {ok: false, error: string}}
 */
export function parseBackup(text) {
  let obj;
  try {
    obj = JSON.parse(String(text ?? '').replace(/^\uFEFF/, '').trim());
  } catch {
    return { ok: false, error: 'JSON として読み取れません。コピーした内容をすべて貼り付けたか確認してください。' };
  }
  if (!obj || typeof obj !== 'object' || obj.format !== BACKUP_FORMAT) {
    return { ok: false, error: 'このアプリのバックアップではありません。' };
  }
  if (!Number.isInteger(obj.version) || obj.version > BACKUP_VERSION) {
    return { ok: false, error: '新しい形式のバックアップです。アプリを更新してから読み込んでください。' };
  }
  const rawPeople = Array.isArray(obj.people) ? obj.people : [];
  const rawProviders = Array.isArray(obj.providers) ? obj.providers : [];
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];

  const uniqueById = (list) => {
    const m = new Map();
    for (const x of list) if (x && !m.has(x.id)) m.set(x.id, x);
    return [...m.values()];
  };
  const people = uniqueById(rawPeople.map(sanitizePerson).filter(Boolean));
  const providers = uniqueById(rawProviders.map(sanitizeProvider).filter(Boolean));
  const entries = uniqueById(rawEntries.map(sanitizeEntry).filter(Boolean));
  const skipped = (rawPeople.length - people.length) + (rawProviders.length - providers.length) + (rawEntries.length - entries.length);

  return {
    ok: true,
    data: { people, providers, entries, settings: sanitizeSettings(obj.settings) },
    counts: { people: people.length, providers: providers.length, entries: entries.length },
    skipped,
    exportedAt: str(obj.exportedAt, 40),
  };
}

/**
 * 読み込んだデータを現在のデータに反映する。
 *  - 'overwrite': 現在のデータを捨てて置き換える
 *  - 'merge'    : 現在のデータに足す。同じ id の登録は更新日時が新しい方を残す。
 *                 id が違っても同じ名前の人・病院は同じものとして扱う。
 * @param {{people, providers, entries, settings}} current
 * @param {{people, providers, entries, settings}} incoming parseBackup の data
 * @param {'overwrite'|'merge'} mode
 */
export function applyBackup(current, incoming, mode) {
  if (mode === 'overwrite') {
    return {
      people: incoming.people,
      providers: incoming.providers,
      entries: incoming.entries,
      settings: { ...defaultSettings(), ...current.settings, incomeByYear: { ...incoming.settings.incomeByYear } },
      stats: { addedEntries: incoming.entries.length, updatedEntries: 0 },
    };
  }
  if (mode !== 'merge') throw new Error(`unknown mode: ${mode}`);

  // 人：id → 名前の順で既存と照合
  const people = [...current.people];
  const personIdMap = new Map();
  for (const p of incoming.people) {
    const byId = people.find((x) => x.id === p.id);
    const byName = byId ?? people.find((x) => looseKey(x.name) === looseKey(p.name));
    if (byName) personIdMap.set(p.id, byName.id);
    else { people.push({ ...p, sort: people.length }); personIdMap.set(p.id, p.id); }
  }

  // 病院：id → 承認済みの名前（表示名・別名）の順で既存と照合し、別名を統合
  let providers = current.providers.map((p) => ({ ...p }));
  const providerIdMap = new Map();
  for (const p of incoming.providers) {
    const target = providers.find((x) => x.id === p.id)
      ?? resolveProvider(p.name, providers)
      ?? (p.aliases ?? []).map((a) => resolveProvider(a, providers)).find(Boolean);
    if (target) {
      let merged = { ...target };
      for (const n of [p.name, ...(p.aliases ?? [])]) merged = { ...merged, aliases: addAlias(merged, n) };
      merged.notSameAs = [...new Set([...(target.notSameAs ?? []), ...(p.notSameAs ?? [])])];
      providers = providers.map((x) => (x.id === target.id ? merged : x));
      providerIdMap.set(p.id, target.id);
    } else {
      providers.push({ ...p });
      providerIdMap.set(p.id, p.id);
    }
  }
  // notSameAs の id も付け替える
  providers = providers.map((p) => ({
    ...p,
    notSameAs: [...new Set((p.notSameAs ?? []).map((id) => providerIdMap.get(id) ?? id))].filter((id) => id !== p.id),
  }));

  // 登録：同じ id なら更新日時が新しい方
  const entries = [...current.entries];
  const indexById = new Map(entries.map((e, i) => [e.id, i]));
  let addedEntries = 0;
  let updatedEntries = 0;
  for (const e of incoming.entries) {
    const mapped = {
      ...e,
      personId: personIdMap.get(e.personId) ?? e.personId,
      providerId: providerIdMap.get(e.providerId) ?? e.providerId,
    };
    const i = indexById.get(e.id);
    if (i === undefined) {
      indexById.set(e.id, entries.length);
      entries.push(mapped);
      addedEntries++;
    } else if ((mapped.updatedAt ?? 0) > (entries[i].updatedAt ?? 0)) {
      entries[i] = mapped;
      updatedEntries++;
    }
  }

  const incomeByYear = { ...incoming.settings.incomeByYear, ...current.settings?.incomeByYear };
  return {
    people,
    providers,
    entries,
    settings: { ...defaultSettings(), ...current.settings, incomeByYear },
    stats: { addedEntries, updatedEntries },
  };
}
