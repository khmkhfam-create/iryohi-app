import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDateText, findDates, isValidIsoDate, yearOf, isInYear, defaultTaxYear, formatDate,
} from '../js/core/dates.js';
import { parseYen, formatYen, sumYen } from '../js/core/money.js';

test('西暦の日付を読む', () => {
  assert.equal(parseDateText('2026/1/5'), '2026-01-05');
  assert.equal(parseDateText('2026年12月31日'), '2026-12-31');
  assert.equal(parseDateText('２０２６－０１－０５'), '2026-01-05');
  assert.equal(parseDateText('2026. 3. 9'), '2026-03-09');
});

test('和暦の日付を読む', () => {
  assert.equal(parseDateText('令和8年1月5日'), '2026-01-05');
  assert.equal(parseDateText('R8.1.5'), '2026-01-05');
  assert.equal(parseDateText('令和元年5月1日'), '2019-05-01');
  assert.equal(parseDateText('H31.4.30'), '2019-04-30');
  assert.equal(parseDateText('r07/12/31'), '2025-12-31');
});

test('不正な日付・判断できない日付は null', () => {
  assert.equal(parseDateText('2026/2/30'), null);
  assert.equal(parseDateText('26/1/5'), null, '2 桁の年は判断しない');
  assert.equal(parseDateText('2026/1/5 〜 2026/1/9'), null, '複数あれば決めない');
  assert.equal(parseDateText(''), null);
  assert.equal(isValidIsoDate('2024-02-29'), true, 'うるう年');
  assert.equal(isValidIsoDate('2025-02-29'), false);
});

test('年またぎ: 12/31 と 1/1 は別の年に集計される', () => {
  assert.equal(yearOf('2025-12-31'), 2025);
  assert.equal(yearOf('2026-01-01'), 2026);
  assert.equal(isInYear('2025-12-31', 2026), false);
  assert.equal(isInYear('2026-01-01', 2026), true);
  assert.equal(isInYear('2026-12-31', 2026), true);
  assert.equal(parseDateText('令和7年12月31日'), '2025-12-31');
  assert.equal(parseDateText('令和8年1月1日'), '2026-01-01');
  const found = findDates('診療期間 2025/12/28～2026/01/04');
  assert.deepEqual(found.map((f) => f.iso), ['2025-12-28', '2026-01-04']);
});

test('既定の対象年: 1〜3 月は前年', () => {
  assert.equal(defaultTaxYear(new Date(2026, 1, 15)), 2025);
  assert.equal(defaultTaxYear(new Date(2026, 3, 1)), 2026);
  assert.equal(formatDate('2026-01-05'), '2026/01/05');
});

test('金額を整数の円で読む', () => {
  assert.equal(parseYen('1,234'), 1234);
  assert.equal(parseYen('￥1,234'), 1234);
  assert.equal(parseYen('１２３４円'), 1234);
  assert.equal(parseYen(' 0 '), 0);
  assert.equal(parseYen('12.5'), null, '小数は受け付けない');
  assert.equal(parseYen('-100'), null, '負の数は受け付けない');
  assert.equal(parseYen('abc'), null);
  assert.equal(parseYen(''), null);
  assert.equal(parseYen(1.5), null);
});

test('金額の合計に浮動小数点の誤差が出ない', () => {
  assert.equal(sumYen(Array(1000).fill(333)), 333000);
  assert.equal(sumYen(['1,000', 2000, null, '3000円']), 6000);
  assert.equal(formatYen(1234567), '1,234,567');
  assert.equal(formatYen(0), '0');
});
