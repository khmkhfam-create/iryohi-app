// アプリの状態と操作。画面（DOM）からは独立させ、保存は db.js に任せる。
import { openDb, readAll, writeDiff, replaceAll, deleteDb, DB_NAMES } from './db.js';
import { defaultSettings, applyBackup } from './core/backup.js';
import {
  cleanName, looseKey, resolveProvider, addAlias, providerNames, nameSimilarity,
  mergeProviders as mergeProvidersPure, splitProvider as splitProviderPure, markNotSame as markNotSamePure,
} from './core/normalize.js';
import { parseYen } from './core/money.js';
import { isValidIsoDate, defaultTaxYear } from './core/dates.js';
import { CATEGORY_KEYS } from './core/aggregate.js';
import { buildSampleData } from './sample-data.js';

const MODE_KEY = 'iryohi:mode';
const ALIAS_MIN_SIMILARITY = 0.5;

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const listeners = new Set();
let db = null;

/** 現在の状態（直接書き換えない） */
export const state = {
  mode: 'real',
  ready: false,
  data: { people: [], providers: [], entries: [], settings: defaultSettings() },
  year: defaultTaxYear(),
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify() {
  for (const fn of listeners) fn(state);
}

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'sample' ? 'sample' : 'real';
  } catch {
    return 'real';
  }
}
function writeMode(mode) {
  try {
    if (mode === 'sample') localStorage.setItem(MODE_KEY, 'sample');
    else localStorage.removeItem(MODE_KEY);
  } catch { /* 保存できなくても動作は続ける */ }
}

async function load(mode) {
  if (db) db.close();
  db = await openDb(DB_NAMES[mode]);
  const raw = await readAll(db);
  state.mode = mode;
  state.data = {
    people: raw.people.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    providers: raw.providers,
    entries: raw.entries,
    settings: { ...defaultSettings(), ...(raw.settings ?? {}) },
  };
  if (Number.isInteger(state.data.settings.selectedYear)) state.year = state.data.settings.selectedYear;
  state.ready = true;
}

export async function init() {
  await load(readMode());
  notify();
}

/** 新しい状態を保存して画面に知らせる */
async function commit(next) {
  const prev = state.data;
  await writeDiff(db, prev, next);
  state.data = next;
  notify();
}

/** 登録がなくなった病院を取り除く */
function dropOrphanProviders(data) {
  const used = new Set(data.entries.map((e) => e.providerId));
  const providers = data.providers.filter((p) => used.has(p.id));
  if (providers.length === data.providers.length) return data;
  const ids = new Set(providers.map((p) => p.id));
  return {
    ...data,
    providers: providers.map((p) => ((p.notSameAs ?? []).some((id) => !ids.has(id))
      ? { ...p, notSameAs: p.notSameAs.filter((id) => ids.has(id)) } : p)),
  };
}

// ── 年・設定 ──────────────────────────────────────────
export async function setYear(year) {
  state.year = year;
  await commit({ ...state.data, settings: { ...state.data.settings, selectedYear: year } });
}

export async function setIncome(year, value) {
  const incomeByYear = { ...state.data.settings.incomeByYear };
  const yen = parseYen(value);
  if (yen === null) delete incomeByYear[year];
  else incomeByYear[year] = yen;
  await commit({ ...state.data, settings: { ...state.data.settings, incomeByYear } });
}

// ── 人 ───────────────────────────────────────────────
export async function addPerson(name) {
  const n = cleanName(name);
  if (!n) throw new Error('名前を入力してください');
  if (state.data.people.some((p) => looseKey(p.name) === looseKey(n))) throw new Error(`「${n}」はすでにあります`);
  const sort = state.data.people.reduce((m, p) => Math.max(m, (p.sort ?? 0) + 1), 0);
  const person = { id: newId(), name: n, sort };
  await commit({ ...state.data, people: [...state.data.people, person] });
  return person;
}

export async function renamePerson(id, name) {
  const n = cleanName(name);
  if (!n) throw new Error('名前を入力してください');
  if (state.data.people.some((p) => p.id !== id && looseKey(p.name) === looseKey(n))) throw new Error(`「${n}」はすでにあります`);
  await commit({ ...state.data, people: state.data.people.map((p) => (p.id === id ? { ...p, name: n } : p)) });
}

/** 人を削除する。登録がある場合は reassignTo に付け替える（指定がなければ登録も削除） */
export async function deletePerson(id, reassignTo = null) {
  let entries = state.data.entries;
  if (reassignTo) entries = entries.map((e) => (e.personId === id ? { ...e, personId: reassignTo, updatedAt: Date.now() } : e));
  else entries = entries.filter((e) => e.personId !== id);
  const settings = state.data.settings.lastPersonId === id
    ? { ...state.data.settings, lastPersonId: reassignTo ?? '' } : state.data.settings;
  await commit(dropOrphanProviders({ ...state.data, people: state.data.people.filter((p) => p.id !== id), entries, settings }));
}

// ── 登録 ─────────────────────────────────────────────
/**
 * 入力内容を検証する。
 * @returns {Record<string,string>} 項目名 → エラーメッセージ
 */
export function validateEntryInput(input) {
  const errors = {};
  if (!input.personId || !state.data.people.some((p) => p.id === input.personId)) errors.person = '使った人を選んでください';
  if (!isValidIsoDate(input.date)) errors.date = '日付を入力してください';
  if (!cleanName(input.providerName)) errors.provider = '病院・薬局名を入力してください';
  const amount = parseYen(input.amount);
  if (amount === null || amount <= 0) errors.amount = '金額を整数（円）で入力してください';
  if (!CATEGORY_KEYS.includes(input.category)) errors.category = '区分を選んでください';
  const reimbursed = input.reimbursed === '' || input.reimbursed == null ? 0 : parseYen(input.reimbursed);
  if (reimbursed === null) errors.reimbursed = '補填額は整数（円）で入力してください（なければ 0）';
  return errors;
}

/**
 * 登録の保存先になる病院を決める（保存はしない）。
 *  1. 候補から選んだ病院（名前を変えていない場合）
 *  2. 承認済みの名前（表示名・別名）と一致する病院
 *  3. どちらもなければ新しい病院
 */
export function planProvider(providerName, selectedProviderId, providers = state.data.providers) {
  const name = cleanName(providerName);
  const selected = providers.find((p) => p.id === selectedProviderId);
  if (selected && providerNames(selected).some((n) => looseKey(n) === looseKey(name))) return { provider: selected, isNew: false };
  const resolved = resolveProvider(name, providers);
  if (resolved) return { provider: resolved, isNew: false };
  return { provider: { id: newId(), name, aliases: [], notSameAs: [] }, isNew: true };
}

/**
 * 登録を保存する（新規・編集）。
 * OCR で読んだ名前（rawName）が病院名と違い、かつ似ている場合（読み違いなど）は、
 * 利用者が確認した別名として覚え、次からは自動でこの病院に寄せる。
 * 似ていない場合（別の行を読んだなど）は覚えない。
 */
export async function saveEntry(input) {
  const errors = validateEntryInput(input);
  if (Object.keys(errors).length) throw Object.assign(new Error('入力内容を確認してください'), { errors });

  const { provider, isNew } = planProvider(input.providerName, input.selectedProviderId);
  let providerRecord = provider;
  const rawName = cleanName(input.rawName) || cleanName(input.providerName);
  if (rawName && !providerNames(providerRecord).some((n) => looseKey(n) === looseKey(rawName))
    && nameSimilarity(rawName, providerRecord.name) >= ALIAS_MIN_SIMILARITY) {
    providerRecord = { ...providerRecord, aliases: addAlias(providerRecord, rawName) };
  }
  const providers = isNew
    ? [...state.data.providers, providerRecord]
    : state.data.providers.map((p) => (p.id === providerRecord.id ? providerRecord : p));

  const now = Date.now();
  const existing = input.id ? state.data.entries.find((e) => e.id === input.id) : null;
  const entry = {
    id: existing?.id ?? newId(),
    kind: input.kind === 'transport' ? 'transport' : 'receipt',
    date: input.date,
    personId: input.personId,
    providerId: providerRecord.id,
    rawName,
    category: input.kind === 'transport' ? 'other' : input.category,
    amount: parseYen(input.amount),
    reimbursed: parseYen(input.reimbursed === '' || input.reimbursed == null ? 0 : input.reimbursed) ?? 0,
    route: cleanName(input.route ?? ''),
    memo: String(input.memo ?? '').trim(),
    storageMemo: String(input.storageMemo ?? '').trim(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const entries = existing
    ? state.data.entries.map((e) => (e.id === entry.id ? entry : e))
    : [...state.data.entries, entry];
  const settings = { ...state.data.settings, lastPersonId: input.personId };
  await commit(dropOrphanProviders({ ...state.data, providers, entries, settings }));
  return entry;
}

export async function deleteEntry(id) {
  await commit(dropOrphanProviders({ ...state.data, entries: state.data.entries.filter((e) => e.id !== id) }));
}

// ── 病院（名寄せ） ────────────────────────────────────
export async function mergeProviders(keepId, removeId, keepName = null) {
  const keepBefore = state.data.providers.find((p) => p.id === keepId);
  let { providers, entries } = mergeProvidersPure(state.data, keepId, removeId);
  if (keepName && keepName !== keepBefore?.name) providers = renameInList(providers, keepId, keepName);
  await commit({ ...state.data, providers, entries });
}

function renameInList(providers, id, name) {
  const n = cleanName(name);
  return providers.map((p) => {
    if (p.id !== id || p.name === n) return p;
    // 古い表示名は別名として残し、新しい表示名は別名から外す
    const aliases = addAlias({ ...p, name: n, aliases: p.aliases.filter((a) => looseKey(a) !== looseKey(n)) }, p.name);
    return { ...p, name: n, aliases };
  });
}

export async function renameProvider(id, name) {
  const n = cleanName(name);
  if (!n) throw new Error('名前を入力してください');
  const other = resolveProvider(n, state.data.providers.filter((p) => p.id !== id));
  if (other) throw new Error(`「${other.name}」がすでにあります。統合を使ってください`);
  await commit({ ...state.data, providers: renameInList(state.data.providers, id, n) });
}

export async function removeAlias(id, alias) {
  await commit({
    ...state.data,
    providers: state.data.providers.map((p) => (p.id === id ? { ...p, aliases: p.aliases.filter((a) => a !== alias) } : p)),
  });
}

export async function splitProvider(providerId, entryIds, newName) {
  const { providers, entries } = splitProviderPure(state.data, providerId, entryIds, newName, newId());
  await commit(dropOrphanProviders({ ...state.data, providers, entries }));
}

export async function markNotSame(idA, idB) {
  await commit({ ...state.data, providers: markNotSamePure(state.data.providers, idA, idB) });
}

// ── バックアップ・削除・サンプル ───────────────────────
export async function importBackup(incoming, mode) {
  const result = applyBackup(state.data, incoming, mode);
  const { stats, ...data } = result;
  data.people = data.people.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  await replaceAll(db, data);
  state.data = data;
  notify();
  return stats;
}

/** 現在のモードのデータをすべて削除する */
export async function deleteAllData() {
  const empty = { people: [], providers: [], entries: [], settings: defaultSettings() };
  await replaceAll(db, empty);
  state.data = empty;
  notify();
}

export async function startSample() {
  db?.close();
  db = null;
  await deleteDb(DB_NAMES.sample);
  db = await openDb(DB_NAMES.sample);
  const data = buildSampleData(state.year, newId);
  await replaceAll(db, data);
  writeMode('sample');
  await load('sample');
  notify();
}

/** サンプルを終了し、サンプル用のデータベースを丸ごと削除する */
export async function endSample() {
  db?.close();
  db = null;
  await deleteDb(DB_NAMES.sample);
  writeMode('real');
  await load('real');
  notify();
}

/** 保存領域の永続化を求める（ブラウザが自動でデータを消しにくくなる） */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}
