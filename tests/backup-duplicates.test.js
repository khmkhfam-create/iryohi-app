import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serializeBackup, parseBackup, applyBackup, defaultSettings } from '../js/core/backup.js';
import { findDuplicates, duplicateIds } from '../js/core/duplicates.js';

const baseState = () => ({
  people: [{ id: 'p1', name: '太郎', sort: 0 }],
  providers: [{ id: 'h1', name: '山田クリニック', aliases: ['(医)山田クリニック'], notSameAs: [] }],
  entries: [{
    id: 'e1', kind: 'receipt', date: '2026-01-05', personId: 'p1', providerId: 'h1', rawName: '(医)山田クリニック',
    category: 'treatment', amount: 1500, reimbursed: 0, route: '', memo: 'メモ, "引用"\n改行', storageMemo: '',
    createdAt: 1, updatedAt: 1,
  }],
  settings: { ...defaultSettings(), incomeByYear: { 2026: 1500000 } },
});

test('バックアップ: 書き出したものを読み込むと同じ内容に戻る', () => {
  const state = baseState();
  const text = serializeBackup(state, new Date('2026-12-18T00:00:00Z'));
  const r = parseBackup(text);
  assert.equal(r.ok, true);
  assert.deepEqual(r.counts, { people: 1, providers: 1, entries: 1 });
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.data.entries, state.entries);
  assert.deepEqual(r.data.people, state.people);
  assert.deepEqual(r.data.providers, state.providers);
  assert.deepEqual(r.data.settings.incomeByYear, { 2026: 1500000 });
  assert.equal(r.exportedAt, '2026-12-18T00:00:00.000Z');
});

test('バックアップ: 壊れた JSON・別の形式は読み込まない', () => {
  assert.equal(parseBackup('{').ok, false);
  assert.equal(parseBackup('{"format":"other"}').ok, false);
  assert.equal(parseBackup(JSON.stringify({ format: 'iryohi-backup', version: 99 })).ok, false);
});

test('バックアップ: 不正な登録（日付・金額）は除外して件数を数える', () => {
  const r = parseBackup(JSON.stringify({
    format: 'iryohi-backup', version: 1,
    people: [], providers: [],
    entries: [
      { id: 'ok', date: '2026-01-01', amount: 100 },
      { id: 'bad-date', date: '2026-13-01', amount: 100 },
      { id: 'bad-amount', date: '2026-01-01', amount: 1.5 },
      { id: 'string-amount', date: '2026-01-01', amount: '1,200' },
    ],
  }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.entries.map((e) => [e.id, e.amount]), [['ok', 100], ['string-amount', 1200]]);
  assert.equal(r.skipped, 2);
});

test('バックアップ: 上書き', () => {
  const current = baseState();
  const incoming = parseBackup(serializeBackup({
    people: [{ id: 'p9', name: '次郎', sort: 0 }], providers: [], entries: [], settings: {},
  })).data;
  const r = applyBackup(current, incoming, 'overwrite');
  assert.deepEqual(r.people.map((p) => p.name), ['次郎']);
  assert.equal(r.entries.length, 0);
});

test('バックアップ: 統合（同じ名前の人・病院はまとめ、同じ id は新しい方を残す）', () => {
  const current = baseState();
  const incoming = parseBackup(serializeBackup({
    people: [{ id: 'other-device-p', name: '太郎', sort: 0 }, { id: 'p2', name: '花子', sort: 1 }],
    providers: [{ id: 'other-device-h', name: '山田クリニック', aliases: ['山田ｸﾘﾆｯｸ駅前'], notSameAs: [] }],
    entries: [
      { ...current.entries[0], amount: 1600, updatedAt: 5 }, // 同じ id・新しい
      { id: 'e2', kind: 'receipt', date: '2026-02-01', personId: 'p2', providerId: 'other-device-h', category: 'treatment', amount: 800, updatedAt: 2 },
      { id: 'e3', kind: 'receipt', date: '2026-02-02', personId: 'other-device-p', providerId: 'other-device-h', category: 'treatment', amount: 900, updatedAt: 2 },
    ],
    settings: { incomeByYear: { 2025: 3000000, 2026: 999 } },
  })).data;
  const r = applyBackup(current, incoming, 'merge');
  assert.deepEqual(r.people.map((p) => p.name), ['太郎', '花子']);
  assert.equal(r.providers.length, 1);
  assert.ok(r.providers[0].aliases.includes('山田クリニック駅前'));
  assert.equal(r.entries.length, 3);
  assert.equal(r.entries.find((e) => e.id === 'e1').amount, 1600);
  assert.equal(r.entries.find((e) => e.id === 'e2').providerId, 'h1');
  assert.equal(r.entries.find((e) => e.id === 'e3').personId, 'p1');
  assert.deepEqual(r.settings.incomeByYear, { 2025: 3000000, 2026: 1500000 }, '今の端末の値を優先');
  assert.deepEqual(r.stats, { addedEntries: 2, updatedEntries: 1 });
});

test('重複: 同じ日付・病院・金額を警告する', () => {
  const providers = [{ id: 'h1', name: '山田クリニック' }];
  const entries = [
    { id: 'a', date: '2026-01-05', providerId: 'h1', amount: 1500 },
    { id: 'b', date: '2026-01-05', providerId: 'h1', amount: 1500 },
    { id: 'c', date: '2026-01-06', providerId: 'h1', amount: 1500 },
  ];
  assert.deepEqual(findDuplicates({ date: '2026-01-05', providerId: 'h1', amount: '1,500' }, entries, providers).map((e) => e.id), ['a', 'b']);
  assert.deepEqual(findDuplicates({ id: 'a', date: '2026-01-05', providerId: 'h1', amount: 1500 }, entries, providers).map((e) => e.id), ['b'], '自分自身は除く');
  assert.equal(findDuplicates({ date: '2026-01-05', providerId: 'h1', amount: 1600 }, entries, providers).length, 0);
  assert.deepEqual([...duplicateIds(entries, providers)].sort(), ['a', 'b']);
  // 新しい病院名（未登録）でも名前で比較する
  assert.equal(findDuplicates({ date: '2026-01-05', rawName: 'さくら薬局', amount: 300 },
    [{ id: 'x', date: '2026-01-05', rawName: 'さくら 薬局', amount: 300 }], providers).length, 1);
});
