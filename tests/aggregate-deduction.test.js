import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStatementRows, summarizeRows, buildTree, effectiveReimbursement, yearsWithEntries,
} from '../js/core/aggregate.js';
import { deductionThreshold, estimateDeduction } from '../js/core/deduction.js';

const people = [
  { id: 'p1', name: '太郎', sort: 0 },
  { id: 'p2', name: '花子', sort: 1 },
];
const providers = [
  { id: 'h1', name: '山田クリニック', aliases: [] },
  { id: 'h2', name: 'さくら薬局', aliases: [] },
];
const e = (id, date, personId, providerId, category, amount, reimbursed = 0) => ({
  id, date, personId, providerId, category, amount, reimbursed, createdAt: 0,
});

test('同じ人・病院・区分は明細書の 1 行にまとめる', () => {
  const entries = [
    e('1', '2026-01-10', 'p1', 'h1', 'treatment', 1200),
    e('2', '2026-02-10', 'p1', 'h1', 'treatment', 800),
    e('3', '2026-02-10', 'p1', 'h2', 'medicine', 450),
    e('4', '2026-03-01', 'p2', 'h1', 'treatment', 3000),
  ];
  const rows = buildStatementRows(entries, people, providers, 2026);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.personName, r.providerName, r.categoryLabel, r.amount]), [
    ['太郎', 'さくら薬局', '医薬品購入', 450],
    ['太郎', '山田クリニック', '診療・治療', 2000],
    ['花子', '山田クリニック', '診療・治療', 3000],
  ]);
  assert.equal(summarizeRows(rows).amount, 5450);
});

test('年またぎ: 支払日の年で集計し、前後の年は含めない', () => {
  const entries = [
    e('1', '2025-12-31', 'p1', 'h1', 'treatment', 1000),
    e('2', '2026-01-01', 'p1', 'h1', 'treatment', 2000),
    e('3', '2026-12-31', 'p1', 'h1', 'treatment', 3000),
    e('4', '2027-01-01', 'p1', 'h1', 'treatment', 4000),
  ];
  assert.equal(summarizeRows(buildStatementRows(entries, people, providers, 2026)).amount, 5000);
  assert.equal(summarizeRows(buildStatementRows(entries, people, providers, 2025)).amount, 1000);
  assert.deepEqual(yearsWithEntries(entries), [2027, 2026, 2025]);
});

test('補填額が支払額を超える場合: その行の支払額までしか引かず、他の行からは引かない', () => {
  assert.equal(effectiveReimbursement(10000, 15000), 10000);
  assert.equal(effectiveReimbursement(10000, 3000), 3000);
  const entries = [
    e('1', '2026-05-01', 'p1', 'h1', 'treatment', 100000, 150000), // 入院：保険金が支払を超える
    e('2', '2026-06-01', 'p1', 'h2', 'medicine', 50000, 0),
  ];
  const rows = buildStatementRows(entries, people, providers, 2026);
  const hospital = rows.find((r) => r.providerId === 'h1');
  assert.equal(hospital.reimbursed, 100000);
  assert.equal(hospital.reimbursedInput, 150000);
  assert.equal(hospital.capped, true);
  assert.equal(hospital.net, 0);
  const sum = summarizeRows(rows);
  assert.equal(sum.amount, 150000);
  assert.equal(sum.reimbursed, 100000);
  assert.equal(sum.net, 50000, '超えた 5 万円は薬局の分から引かない');
});

test('一覧の階層: 人 → 病院 → 明細（日付順）と小計', () => {
  const entries = [
    e('2', '2026-02-10', 'p1', 'h1', 'treatment', 800),
    e('1', '2026-01-10', 'p1', 'h1', 'treatment', 1200, 500),
    e('3', '2026-02-10', 'p2', 'h2', 'medicine', 450),
  ];
  const tree = buildTree(entries, people, providers, 2026);
  assert.deepEqual(tree.map((p) => p.name), ['太郎', '花子']);
  assert.equal(tree[0].amount, 2000);
  assert.equal(tree[0].reimbursed, 500);
  assert.equal(tree[0].net, 1500);
  assert.deepEqual(tree[0].providers[0].entries.map((x) => x.id), ['1', '2']);
  assert.equal(tree[1].providers[0].amount, 450);
});

test('控除額: 所得 200 万円未満は所得の 5% を差し引く', () => {
  assert.equal(deductionThreshold(1_500_000), 75_000);
  assert.equal(deductionThreshold(1_999_999), 99_999, '1 円未満は切り捨て');
  assert.equal(deductionThreshold(1_000_019), 50_000);
  assert.equal(deductionThreshold(0), 0);
  const r = estimateDeduction({ net: 120_000, income: 1_500_000 });
  assert.equal(r.threshold, 75_000);
  assert.equal(r.deduction, 45_000);
  assert.equal(r.incomeProvided, true);
});

test('控除額: 所得 200 万円以上・未入力は 10 万円を差し引く', () => {
  assert.equal(deductionThreshold(2_000_000), 100_000);
  assert.equal(deductionThreshold(8_000_000), 100_000);
  const r = estimateDeduction({ net: 150_000, income: null });
  assert.equal(r.threshold, 100_000);
  assert.equal(r.deduction, 50_000);
  assert.equal(r.incomeProvided, false);
  assert.equal(estimateDeduction({ net: 150_000, income: '' }).threshold, 100_000);
  assert.equal(estimateDeduction({ net: 150_000, income: '1,500,000' }).threshold, 75_000);
});

test('控除額: 上限 200 万円', () => {
  const r = estimateDeduction({ net: 5_000_000, income: 10_000_000 });
  assert.equal(r.deduction, 2_000_000);
  assert.equal(r.capped, true);
  assert.equal(estimateDeduction({ net: 2_100_000, income: null }).deduction, 2_000_000);
  assert.equal(estimateDeduction({ net: 2_099_999, income: null }).deduction, 1_999_999);
});

test('控除額: マイナスは 0', () => {
  assert.equal(estimateDeduction({ net: 80_000, income: null }).deduction, 0);
  assert.equal(estimateDeduction({ net: 0, income: 0 }).deduction, 0);
});
