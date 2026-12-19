// サンプルデータ。本番とは別のデータベース（iryohi-sample）にだけ入れる。
// 名前・メモに「サンプル」と明記する。実在の病院・人物ではない。
import { defaultSettings } from './core/backup.js';

/**
 * @param {number} year
 * @param {() => string} newId
 */
export function buildSampleData(year, newId) {
  const now = Date.now();
  const p1 = { id: newId(), name: 'サンプル 太郎', sort: 0 };
  const p2 = { id: newId(), name: 'サンプル 花子', sort: 1 };
  const p3 = { id: newId(), name: 'サンプル 一郎', sort: 2 };

  // 「同じ病院かも」の候補が出るよう、表記ゆれのある名前を含める
  const h1 = { id: newId(), name: 'みどり台クリニック（サンプル）', aliases: [], notSameAs: [] };
  const h1b = { id: newId(), name: '医療法人 みどり台ｸﾘﾆｯｸ（サンプル）', aliases: [], notSameAs: [] };
  const h2 = { id: newId(), name: 'ひかり調剤薬局（サンプル）', aliases: [], notSameAs: [] };
  const h3 = { id: newId(), name: 'こもれび歯科医院（サンプル）', aliases: [], notSameAs: [] };
  const h4 = { id: newId(), name: 'あおぞら総合病院（サンプル）', aliases: [], notSameAs: [] };
  const h5 = { id: newId(), name: 'ほしぞらドラッグ（サンプル）', aliases: [], notSameAs: [] };

  let n = 0;
  const e = (month, day, person, provider, category, amount, extra = {}) => ({
    id: newId(),
    kind: 'receipt',
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    personId: person.id,
    providerId: provider.id,
    rawName: provider.name,
    category,
    amount,
    reimbursed: 0,
    route: '',
    memo: 'サンプル',
    storageMemo: '',
    createdAt: now + n,
    updatedAt: now + n++,
    ...extra,
  });

  const entries = [
    e(1, 12, p1, h1, 'treatment', 1_820),
    e(1, 12, p1, h2, 'medicine', 760),
    e(2, 3, p1, h1b, 'treatment', 1_260),
    e(2, 3, p1, h2, 'medicine', 540),
    e(3, 21, p2, h3, 'treatment', 3_350, { storageMemo: '青いファイル（サンプル）' }),
    e(4, 4, p2, h3, 'treatment', 2_890),
    e(4, 4, p2, h3, 'treatment', 2_890, { memo: 'サンプル（重複の例）' }),
    e(6, 15, p3, h4, 'treatment', 86_400, { reimbursed: 50_000, memo: 'サンプル（入院・保険金あり）' }),
    e(6, 15, p3, h4, 'other', 420, {
      kind: 'transport', route: 'バス：みどり台駅→あおぞら総合病院（往復）', memo: 'サンプル（通院の交通費）',
    }),
    e(9, 30, p1, h5, 'medicine', 1_980, { memo: 'サンプル（市販薬）' }),
    e(11, 8, p2, h1, 'treatment', 2_100),
    e(12, 26, p3, h1, 'treatment', 1_540),
  ];

  return {
    people: [p1, p2, p3],
    providers: [h1, h1b, h2, h3, h4, h5],
    entries,
    settings: { ...defaultSettings(), lastPersonId: p1.id, selectedYear: year },
  };
}
