import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvField, toCsv, statementCsv, detailCsv, BOM } from '../js/core/csv.js';

test('CSV: カンマを含む値は引用符で囲む', () => {
  assert.equal(escapeCsvField('山田,クリニック'), '"山田,クリニック"');
});

test('CSV: 改行を含む値は引用符で囲む', () => {
  assert.equal(escapeCsvField('1行目\n2行目'), '"1行目\n2行目"');
  assert.equal(escapeCsvField('a\r\nb'), '"a\r\nb"');
});

test('CSV: 引用符は 2 つ重ねて、全体を引用符で囲む', () => {
  assert.equal(escapeCsvField('"さくら"薬局'), '"""さくら""薬局"');
  assert.equal(escapeCsvField('a"b,c\nd'), '"a""b,c\nd"');
});

test('CSV: 通常の値・数値・空値', () => {
  assert.equal(escapeCsvField('山田クリニック'), '山田クリニック');
  assert.equal(escapeCsvField(12345), '12345');
  assert.equal(escapeCsvField(0), '0');
  assert.equal(escapeCsvField(null), '');
  assert.equal(escapeCsvField(undefined), '');
  assert.equal(escapeCsvField(' 前後に空白 '), '" 前後に空白 "');
});

test('CSV: 数式として実行されそうな文字列は先頭に \' を付ける', () => {
  assert.equal(escapeCsvField('=1+1'), "'=1+1");
  assert.equal(escapeCsvField('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(escapeCsvField('-x,y'), '"\'-x,y"');
});

test('CSV: UTF-8 BOM 付き・CRLF 改行', () => {
  const csv = toCsv([['a', 'b'], ['c,d', 1]]);
  assert.ok(csv.startsWith(BOM));
  assert.equal(csv, `${BOM}a,b\r\n"c,d",1\r\n`);
  assert.equal(toCsv([['x']], { bom: false }), 'x\r\n');
});

test('明細書形式の CSV', () => {
  const rows = [
    { personName: '太郎', providerName: '山田クリニック, 本院', categoryLabel: '診療・治療', amount: 2000, reimbursed: 0 },
  ];
  const csv = statementCsv(rows);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '医療を受けた人,病院・薬局などの名称,医療費の区分,支払った医療費の額,左のうち補填される金額');
  assert.equal(lines[1], '太郎,"山田クリニック, 本院",診療・治療,2000,0');
});

test('日付つき詳細の CSV: 日付順で、メモの改行・引用符もエスケープする', () => {
  const people = [{ id: 'p1', name: '太郎' }];
  const providers = [{ id: 'h1', name: '山田クリニック' }];
  const entries = [
    { id: '2', date: '2026-02-01', personId: 'p1', providerId: 'h1', category: 'other', kind: 'transport', amount: 420, reimbursed: 0, route: 'A駅→B駅', memo: '往復"バス"', storageMemo: '' },
    { id: '1', date: '2026-01-05', personId: 'p1', providerId: 'h1', category: 'treatment', kind: 'receipt', amount: 1500, reimbursed: 0, memo: '初診\n検査あり', storageMemo: '青いファイル' },
  ];
  const lines = detailCsv(entries, people, providers).slice(1).split('\r\n');
  // レコードの区切りは CRLF。値の中の改行（LF）は引用符の中に残る
  assert.equal(lines[1], '2026/01/05,太郎,山田クリニック,診療・治療,領収書,1500,0,,"初診\n検査あり",青いファイル');
  assert.equal(lines[2], '2026/02/01,太郎,山田クリニック,その他の医療費,交通費,420,0,A駅→B駅,"往復""バス""",');
});
