// 「出力」タブ：国税庁「医療費控除の明細書」の項目に沿った一覧、コピー、CSV。
import { state } from '../store.js';
import { h, clear, toast, downloadText } from './dom.js';
import { copyText, showText } from './clipboard.js';
import { buildStatementRows, summarizeRows, filterByYear } from '../core/aggregate.js';
import { estimateDeduction } from '../core/deduction.js';
import { statementCsv, detailCsv } from '../core/csv.js';
import { formatYen } from '../core/money.js';

const yen = (n) => `${formatYen(n)}円`;

/** 1 行をコピー用の文字列にする（タブ区切り。表計算アプリにもそのまま貼れる） */
function rowText(r) {
  return [r.personName, r.providerName, r.categoryLabel, r.amount, r.reimbursed].join('\t');
}

function fullText(year, rows, sum, est) {
  const lines = [
    `医療費控除の明細書（${year}年分）`,
    ['医療を受けた人', '病院・薬局などの名称', '医療費の区分', '支払った医療費の額', '左のうち補填される金額'].join('\t'),
    ...rows.map(rowText),
    '',
    `医療費の合計\t${sum.amount}`,
    `補填される金額の合計\t${sum.reimbursed}`,
    `差引金額\t${sum.net}`,
    `差し引く額（${est.incomeProvided ? '所得の5%と10万円の少ない方' : '10万円'}）\t${est.threshold}`,
    `医療費控除額の目安\t${est.deduction}`,
    '',
    '※控除額は目安です。最終的な判断は国税庁の最新の案内や税務署で確認してください。',
  ];
  return lines.join('\n');
}

function outputButtons({ label, filename, getText, mime }) {
  // コピー・画面表示では BOM（見えない文字）を外す。ファイルには付ける
  const plain = () => getText().replace(/^\uFEFF/, '');
  return h('div', { class: 'btn-row' },
    h('button', {
      type: 'button', class: 'btn', text: 'ダウンロード',
      on: { click: () => { if (downloadText(filename, getText(), mime)) toast('ダウンロードを開始しました'); else toast('ダウンロードできませんでした。コピーか画面表示を使ってください', { type: 'warn' }); } },
    }),
    h('button', { type: 'button', class: 'btn', text: 'コピー', on: { click: () => copyText(plain(), { label }) } }),
    h('button', { type: 'button', class: 'btn', text: '画面に表示', on: { click: () => showText(plain(), { title: label }) } }),
  );
}

export function renderExport(root) {
  clear(root);
  const year = state.year;
  const { people, providers, entries } = state.data;
  const rows = buildStatementRows(entries, people, providers, year);
  const sum = summarizeRows(rows);
  const est = estimateDeduction({ net: sum.net, income: state.data.settings.incomeByYear?.[year] ?? null });

  root.append(h('h1', { class: 'visually-hidden', text: '出力' }));
  root.append(h('div', { class: 'notice notice-info' },
    h('p', { text: '国税庁の「医療費控除の明細書」の「1 医療費（領収書）の明細」欄に転記する内容です。同じ人・病院・区分は 1 行にまとめています。' }),
    h('p', { text: '控除額は目安です。最終的な判断は国税庁の最新の案内や税務署で確認してください。' })));

  if (!rows.length) {
    root.append(h('p', { class: 'card hint', text: `${year}年の登録はまだありません。` }));
    return;
  }

  const rowList = h('div', {});
  for (const r of rows) {
    rowList.append(h('div', { class: 'stmt-row' },
      h('div', {},
        h('div', { class: 'stmt-name', text: r.providerName }),
        h('div', { class: 'stmt-meta', text: `${r.personName}・${r.categoryLabel}・${r.count}件` })),
      h('div', { class: 'stmt-amount' },
        h('strong', { text: yen(r.amount) }),
        h('div', { class: 'stmt-meta', text: `補填 ${yen(r.reimbursed)}${r.capped ? '（支払額まで）' : ''}` })),
      h('div', {}, h('button', {
        type: 'button', class: 'btn btn-small', text: 'この行をコピー', 'aria-label': `${r.personName} ${r.providerName} の行をコピー`,
        on: { click: () => copyText(rowText(r), { label: `「${r.providerName}」の行` }) },
      })),
    ));
  }

  root.append(
    h('section', { class: 'card', 'aria-labelledby': 'stmt-title' },
      h('h2', { id: 'stmt-title', text: `医療費の明細（${year}年分）` }),
      h('p', { class: 'hint', text: '行のコピーは「人・病院・区分・支払額・補填額」をタブ区切りでコピーします。' }),
      rowList),
    h('section', { class: 'card', 'aria-labelledby': 'total-title' },
      h('h2', { id: 'total-title', text: '合計' }),
      h('dl', { class: 'summary-grid' },
        h('dt', { text: 'Ａ 医療費の合計' }), h('dd', { text: yen(sum.amount) }),
        h('dt', { text: 'Ｂ 補填される金額の合計' }), h('dd', { text: yen(sum.reimbursed) }),
        h('dt', { class: 'total', text: 'Ｃ 差引金額（Ａ−Ｂ）' }), h('dd', { class: 'total', text: yen(sum.net) }),
        h('dt', { text: 'Ｄ 差し引く額' }), h('dd', { text: yen(est.threshold) }),
        h('dt', { class: 'total', text: '控除額の目安（Ｃ−Ｄ）' }), h('dd', { class: 'total deduction', text: yen(est.deduction) })),
      h('p', { class: 'calc-note', text: est.incomeProvided ? '差し引く額は、総所得金額等の5%と10万円の少ない方です。' : '総所得金額等が未入力のため、差し引く額を10万円で計算しています（一覧タブで入力できます）。' }),
      est.capped ? h('p', { class: 'calc-note', text: '上限 200 万円を適用しています。' }) : null),
    h('section', { class: 'card stack', 'aria-labelledby': 'text-title' },
      h('h2', { id: 'text-title', text: '全文' }),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', text: '全文をコピー', on: { click: () => copyText(fullText(year, rows, sum, est), { label: '全文' }) } }),
        h('button', { type: 'button', class: 'btn', text: '画面に表示', on: { click: () => showText(fullText(year, rows, sum, est), { title: `明細書の全文（${year}年分）` }) } }))),
    h('section', { class: 'card stack', 'aria-labelledby': 'csv-title' },
      h('h2', { id: 'csv-title', text: 'CSV（Excel などで開けます）' }),
      h('h3', { text: '明細書形式' }),
      outputButtons({ label: `明細書形式のCSV（${year}年）`, filename: `iryohi_meisaisho_${year}.csv`, mime: 'text/csv;charset=utf-8', getText: () => statementCsv(rows) }),
      h('h3', { text: '日付つきの詳細' }),
      outputButtons({
        label: `詳細のCSV（${year}年）`, filename: `iryohi_shousai_${year}.csv`, mime: 'text/csv;charset=utf-8',
        getText: () => detailCsv(filterByYear(entries, year), people, providers),
      }),
      h('p', { class: 'hint', text: 'CSV は Excel で文字化けしないよう UTF-8（BOM 付き）で作ります。ダウンロードできない場合は「コピー」か「画面に表示」を使ってください。' })),
  );
}
