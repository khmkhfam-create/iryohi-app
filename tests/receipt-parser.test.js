import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReceiptText, normalizeOcrLines } from '../js/core/receipt-parser.js';

test('OCR の文字間の空白を詰める', () => {
  assert.deepEqual(normalizeOcrLines('山 田 ク リ ニ ッ ク\n領収金額 1, 234 円'), ['山田クリニック', '領収金額 1,234 円']);
});

test('病院の領収書: ラベルの近くの値を読む', () => {
  const text = [
    '領 収 書',
    '医療法人社団 山田クリニック',
    '患者氏名 山田 太郎 様',
    '診療日 令和8年1月5日',
    '発行日 令和8年1月5日',
    '保険 合計点数 350点',
    '負担割合 3割',
    '領収金額 1,050円',
    'TEL 03-1234-5678',
  ].join('\n');
  const r = parseReceiptText(text);
  assert.equal(r.date, '2026-01-05');
  assert.equal(r.providerName, '医療法人社団 山田クリニック');
  assert.equal(r.amount, 1050);
  assert.equal(r.category, 'treatment');
  assert.deepEqual(r.needsCheck, []);
});

test('薬局の領収書: 処方箋を出した病院名は使わず、区分は医薬品購入', () => {
  const text = [
    'さくら調剤薬局 駅前店',
    '処方箋発行医療機関 山田クリニック',
    '調剤日 2026/02/10',
    '調剤基本料 42点',
    'ご請求額 ¥620',
    'お預り ¥1,000',
    'お釣り ¥380',
  ].join('\n');
  const r = parseReceiptText(text);
  assert.equal(r.providerName, 'さくら調剤薬局 駅前店');
  assert.equal(r.amount, 620);
  assert.equal(r.date, '2026-02-10');
  assert.equal(r.category, 'medicine');
});

test('ラベルだけの行の次の行にある金額を読む', () => {
  const r = parseReceiptText('田中医院\n2026年3月1日\n保険 保険外 領収金額\n1,200 0 1,200');
  assert.equal(r.amount, 1200);
  assert.equal(r.date, '2026-03-01');
  assert.ok(r.needsCheck.includes('date'), 'ラベルのない日付は要確認');
});

test('確定できない項目は空欄にして要確認にする（推測で埋めない）', () => {
  const r = parseReceiptText([
    '山田クリニック',
    'さくら内科',
    '2026/01/05',
    '2026/01/12',
    '合計 1,000',
    '合計 2,000',
  ].join('\n'));
  assert.equal(r.date, '', '日付が 2 つあり、どちらか決められない');
  assert.equal(r.amount, null, '合計が食い違う');
  assert.equal(r.providerName, '', '病院名の候補が 2 つ');
  assert.deepEqual(r.providerCandidates, ['山田クリニック', 'さくら内科']);
  assert.equal(r.category, '');
  assert.deepEqual(r.needsCheck.sort(), ['amount', 'category', 'date', 'provider']);
});

test('何も読めないときはすべて空欄', () => {
  const r = parseReceiptText('');
  assert.equal(r.date, '');
  assert.equal(r.providerName, '');
  assert.equal(r.amount, null);
  assert.equal(r.category, '');
});

test('合計点数や年号を金額と取り違えない', () => {
  const r = parseReceiptText('山田クリニック\n合計点数 2026\n請求額 3,000円\n2026年1月5日 発行');
  assert.equal(r.amount, 3000);
  assert.equal(r.date, '2026-01-05');
});
