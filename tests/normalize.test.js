import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  providerKey, looseKey, nameSimilarity, findMergeCandidates, resolveProvider,
  mergeProviders, splitProvider, markNotSame, suggestProviders, facilityType,
} from '../js/core/normalize.js';

test('表記ゆれ: 全角半角・空白・法人の種類を除いた正規化キーが一致する', () => {
  const variants = [
    '山田クリニック',
    '医療法人 山田クリニック',
    '医療法人社団　山田クリニック',
    '(医)山田ｸﾘﾆｯｸ',
    '（医）山田クリニック',
    '社会医療法人 山田 クリニック',
    '医療法人社団 健康会 山田クリニック',
  ];
  for (const v of variants) assert.equal(providerKey(v), providerKey('山田クリニック'), v);
});

test('表記ゆれ: 株式会社・有限会社・調剤薬局などを除く', () => {
  assert.equal(providerKey('株式会社さくら調剤薬局'), providerKey('さくら薬局'));
  assert.equal(providerKey('㈲さくら薬局'), providerKey('さくら調剤薬局'));
  assert.equal(providerKey('さくら薬局 株式会社'), providerKey('サクラ薬局'));
  assert.equal(providerKey('ＡＢＣ薬局'), providerKey('abc 保険薬局'));
});

test('表記ゆれ: OCR が小さい「ッ」を「ツ」と読んでも候補になる', () => {
  assert.equal(providerKey('山田クリニツク'), providerKey('山田クリニック'));
  assert.ok(nameSimilarity('山田内科クリニック', '山田クリニック') >= 0.7);
});

test('名前の一部だけを含む場合も候補になる', () => {
  assert.ok(nameSimilarity('健康会山田クリニック', '山田クリニック') >= 0.9);
});

test('別の病院は候補にしない', () => {
  assert.ok(nameSimilarity('山田クリニック', '田中医院') < 0.7);
  assert.ok(nameSimilarity('さくら内科クリニック', 'さくら小児科クリニック') < 0.7, '診療科が違う');
  assert.ok(nameSimilarity('あおば薬局', 'あおばクリニック') < 0.7, '薬局と病院');
  assert.ok(nameSimilarity('中央病院', '中央歯科') < 0.7);
});

test('facilityType', () => {
  assert.equal(facilityType('さくら調剤薬局'), 'pharmacy');
  assert.equal(facilityType('山田クリニック'), 'medical');
  assert.equal(facilityType('さくら'), 'unknown');
});

test('findMergeCandidates: 類似ペアを返し、「別の病院」と判定済みは除く', () => {
  const providers = [
    { id: 'a', name: '山田クリニック', aliases: [] },
    { id: 'b', name: '医療法人 山田ｸﾘﾆｯｸ', aliases: [] },
    { id: 'c', name: '田中医院', aliases: [] },
  ];
  const c = findMergeCandidates(providers);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].a.id, c[0].b.id], ['a', 'b']);
  assert.equal(c[0].score, 1);

  const marked = markNotSame(providers, 'a', 'b');
  assert.equal(findMergeCandidates(marked).length, 0);
});

test('resolveProvider: 承認済みの名前（表示名・別名）だけに自動で寄せる', () => {
  const providers = [{ id: 'a', name: '山田クリニック', aliases: ['医療法人 山田ｸﾘﾆｯｸ'] }];
  assert.equal(resolveProvider('山田 クリニック', providers)?.id, 'a');
  assert.equal(resolveProvider('医療法人　山田クリニック', providers)?.id, 'a', '別名と全角半角違い');
  assert.equal(resolveProvider('(医)山田クリニック', providers), null, '未承認の表記には寄せない');
  assert.equal(looseKey('ＡＢＣ 薬局'), 'abc薬局');
});

test('mergeProviders: 登録を付け替え、名前を別名に残す', () => {
  const state = {
    providers: [
      { id: 'a', name: '山田クリニック', aliases: [], notSameAs: [] },
      { id: 'b', name: '(医)山田クリニック', aliases: ['山田ｸﾘﾆｯｸ'], notSameAs: ['c'] },
      { id: 'c', name: '田中医院', aliases: [], notSameAs: ['b'] },
    ],
    entries: [
      { id: 'e1', providerId: 'a' },
      { id: 'e2', providerId: 'b' },
    ],
  };
  const r = mergeProviders(state, 'a', 'b');
  assert.equal(r.providers.length, 2);
  const a = r.providers.find((p) => p.id === 'a');
  assert.deepEqual(a.aliases, ['(医)山田クリニック']); // 山田ｸﾘﾆｯｸ は表示名と同じ表記なので入れない
  assert.deepEqual(a.notSameAs, ['c']);
  assert.deepEqual(r.providers.find((p) => p.id === 'c').notSameAs, ['a']);
  assert.ok(r.entries.every((e) => e.providerId === 'a'));
  assert.equal(resolveProvider('(医)山田クリニック', r.providers)?.id, 'a');
});

test('splitProvider: 選んだ登録を新しい病院に移し、「別の病院」として記録する', () => {
  const state = {
    providers: [{ id: 'a', name: '山田クリニック', aliases: ['山田眼科'], notSameAs: [] }],
    entries: [
      { id: 'e1', providerId: 'a', rawName: '山田クリニック' },
      { id: 'e2', providerId: 'a', rawName: '山田眼科' },
    ],
  };
  const r = splitProvider(state, 'a', ['e2'], '山田眼科', 'n');
  assert.equal(r.entries.find((e) => e.id === 'e2').providerId, 'n');
  assert.equal(r.entries.find((e) => e.id === 'e1').providerId, 'a');
  const a = r.providers.find((p) => p.id === 'a');
  assert.deepEqual(a.aliases, [], '移した名前は元の病院の別名から外す');
  assert.ok(a.notSameAs.includes('n'));
  assert.equal(resolveProvider('山田眼科', r.providers)?.id, 'n');
  assert.throws(() => splitProvider(state, 'a', [], 'x', 'n2'));
});

test('suggestProviders: 似ている既存の病院を類似度順に返す', () => {
  const providers = [
    { id: 'a', name: '山田クリニック', aliases: [] },
    { id: 'b', name: '田中医院', aliases: [] },
  ];
  const s = suggestProviders('医療法人 山田ｸﾘﾆｯｸ', providers);
  assert.equal(s[0].provider.id, 'a');
  assert.equal(s.length, 1);
});
