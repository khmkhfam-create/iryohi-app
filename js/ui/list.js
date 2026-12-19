// 「一覧」タブ：人 → 病院 → 明細のアコーディオンと、合計・控除額の目安。
import { state, setIncome } from '../store.js';
import { h, clear, toast, uniqueId } from './dom.js';
import { openEntryEditor } from './entry-editor.js';
import { buildTree, buildStatementRows, summarizeRows, categoryLabel, filterByYear } from '../core/aggregate.js';
import { estimateDeduction } from '../core/deduction.js';
import { findMergeCandidates } from '../core/normalize.js';
import { duplicateIds } from '../core/duplicates.js';
import { formatYen, parseYen } from '../core/money.js';
import { formatMonthDay } from '../core/dates.js';

// 開いているアコーディオンを再描画後も保つ
const openKeys = new Set();

const yen = (n) => `${formatYen(n)}円`;

function summaryCard(year, sum) {
  const incomeValue = state.data.settings.incomeByYear?.[year];
  const est = estimateDeduction({ net: sum.net, income: incomeValue ?? null });
  const incomeId = uniqueId('income');
  const incomeInput = h('input', {
    type: 'text', id: incomeId, inputmode: 'numeric', autocomplete: 'off', placeholder: '未入力（10万円で計算）',
    value: incomeValue != null ? formatYen(incomeValue) : '', 'aria-describedby': `${incomeId}-hint`,
  });
  const saveIncome = async () => {
    const raw = incomeInput.value.trim();
    if (raw && parseYen(raw) === null) { toast('総所得金額等は整数（円）で入力してください', { type: 'warn' }); return; }
    if ((raw ? parseYen(raw) : undefined) === incomeValue) return;
    await setIncome(year, raw);
    toast(raw ? '総所得金額等を保存しました' : '総所得金額等を未入力に戻しました');
  };
  incomeInput.addEventListener('change', saveIncome);
  incomeInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') incomeInput.blur(); });

  return h('section', { class: 'card', 'aria-labelledby': 'sum-title' },
    h('h2', { id: 'sum-title', text: `${year}年の合計` }),
    h('dl', { class: 'summary-grid' },
      h('dt', { text: '支払った医療費' }), h('dd', { text: yen(sum.amount) }),
      h('dt', { text: '補填される金額' }), h('dd', { text: `− ${yen(sum.reimbursed)}` }),
      h('dt', { class: 'total', text: '実質の医療費' }), h('dd', { class: 'total', text: yen(sum.net) }),
      h('dt', { text: `差し引く額 ${est.incomeProvided ? '（所得の5%と10万円の少ない方）' : '（10万円）'}` }), h('dd', { text: `− ${yen(est.threshold)}` }),
      h('dt', { class: 'total', text: '控除額の目安' }), h('dd', { class: 'total deduction', text: yen(est.deduction) }),
    ),
    est.capped ? h('p', { class: 'calc-note', text: '医療費控除の上限 200 万円を適用しています。' }) : null,
    sum.reimbursedInput > sum.reimbursed
      ? h('p', { class: 'calc-note', text: `補填額が支払額を超える行があります。超えた分（${yen(sum.reimbursedInput - sum.reimbursed)}）は他の医療費から差し引いていません。` })
      : null,
    h('p', { class: 'calc-note' }, h('strong', { text: 'これは目安です。' }), ' 最終的な判断は、国税庁の最新の案内や税務署で確認してください。'),
    h('div', { class: 'field' },
      h('label', { for: incomeId, text: '総所得金額等（任意）' }),
      h('div', { class: 'yen-input' }, incomeInput),
      h('p', { class: 'hint', id: `${incomeId}-hint`, text: '所得が 200 万円未満の人は、入力すると「所得の5%」で計算します。未入力なら 10 万円で計算します。' }),
    ),
  );
}

export function renderList(root, { openSettings }) {
  clear(root);
  const year = state.year;
  const { people, providers, entries } = state.data;
  const rows = buildStatementRows(entries, people, providers, year);
  const sum = summarizeRows(rows);
  const tree = buildTree(entries, people, providers, year);
  const dupIds = duplicateIds(filterByYear(entries, year), providers);
  const candidates = findMergeCandidates(providers);

  root.append(h('h1', { class: 'visually-hidden', text: '一覧' }));

  if (candidates.length) {
    root.append(h('div', { class: 'notice notice-info' },
      h('p', { text: `「同じ病院かも」の候補が ${candidates.length} 件あります。` }),
      h('button', { type: 'button', class: 'btn btn-small', text: '確認する', on: { click: () => openSettings('providers') } })));
  }

  root.append(summaryCard(year, sum));

  if (!tree.length) {
    root.append(h('p', { class: 'card hint', text: `${year}年の登録はまだありません。上の ◀ ▶ で年を切り替えられます。` }));
    return;
  }

  root.append(h('h2', { text: '使った人 → 病院ごとの明細' }));
  for (const person of tree) {
    const pKey = `p:${person.personId}`;
    const personDetails = h('details', { class: 'acc', open: openKeys.has(pKey) || tree.length === 1 },
      h('summary', {},
        h('span', {}, person.name, h('span', { class: 'acc-sub', text: `${person.count}件${person.reimbursed ? `・補填 ${yen(person.reimbursed)}` : ''}` })),
        h('span', { class: 'acc-amount', text: yen(person.amount) })));
    personDetails.addEventListener('toggle', () => (personDetails.open ? openKeys.add(pKey) : openKeys.delete(pKey)));

    for (const pv of person.providers) {
      const vKey = `${pKey}:${pv.providerId}`;
      const pvDetails = h('details', { class: 'acc', open: openKeys.has(vKey) },
        h('summary', {},
          h('span', {}, pv.name, h('span', { class: 'acc-sub', text: `${pv.count}件・小計${pv.reimbursed ? `（補填 ${yen(pv.reimbursed)}）` : ''}` })),
          h('span', { class: 'acc-amount', text: yen(pv.amount) })));
      pvDetails.addEventListener('toggle', () => (pvDetails.open ? openKeys.add(vKey) : openKeys.delete(vKey)));
      pvDetails.append(h('ul', { class: 'entry-list' }, pv.entries.map((e) => {
        const tags = [e.kind === 'transport' ? '交通費' : categoryLabel(e.category)];
        if (e.reimbursed) tags.push(`補填 ${yen(e.reimbursed)}`);
        if (e.memo) tags.push(e.memo);
        return h('li', {}, h('button', {
          type: 'button', class: 'entry-row', on: { click: () => openEntryEditor({ entry: e }) },
          'aria-label': `${formatMonthDay(e.date)} ${yen(e.amount)} ${tags.join(' ')}${dupIds.has(e.id) ? ' 重複かも' : ''} を編集`,
        },
        h('span', { class: 'entry-date', text: formatMonthDay(e.date) }),
        h('span', { class: 'entry-main' },
          h('span', { class: 'entry-sub', text: tags.join('・') }),
          dupIds.has(e.id) ? h('span', { class: 'badge badge-dup', text: '重複かも' }) : null),
        h('span', { class: 'entry-amount', text: yen(e.amount) })));
      })));
      personDetails.append(pvDetails);
    }
    root.append(personDetails);
  }
  root.append(h('p', { class: 'hint', text: '明細をタップすると編集・削除できます。' }));
}
