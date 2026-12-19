// 病院・薬局名の名寄せ。DOM に依存しない純粋関数。
//
// 用語
//  - looseKey   : 全角半角・空白・大文字小文字だけをそろえたキー。
//                 承認済みの名前（表示名・別名）との「完全一致」判定に使う。
//  - providerKey: さらに法人の種類（医療法人・株式会社など）や「調剤薬局」などを
//                 除いたキー。「同じ病院かも」の候補探しに使う。

/** 法人の種類など、先頭・末尾から取り除く語（長いものから順に判定する） */
const CORP_WORDS = [
  '地方独立行政法人', '独立行政法人', '国立大学法人', '公立大学法人',
  '社会医療法人財団', '社会医療法人社団', '社会医療法人', '特定医療法人',
  '医療法人財団', '医療法人社団', '医療法人',
  '一般社団法人', '一般財団法人', '公益社団法人', '公益財団法人',
  '社会福祉法人', '学校法人', '宗教法人', '生活協同組合', '医療生活協同組合',
  '株式会社', '有限会社', '合同会社', '合資会社', '合名会社',
].sort((a, b) => b.length - a.length);

/** 括弧つきの略称。NFKC で ㈱→(株) などに変換された後に判定する */
const CORP_ABBR = ['(医社)', '(医財)', '(社医)', '(医)', '(株)', '(有)', '(合)', '(社)', '(財)', '(福)', '(学)', '(独)', '(生協)'];

/** 末尾から取り除く語（長いものから順に判定する） */
const SUFFIX_WORDS = ['保険調剤薬局', '調剤薬局', '保険薬局', '調剤センター', '薬局'].sort((a, b) => b.length - a.length);

const DASHES = /[\-‐‑‒–—―−ｰ]/g;
const SYMBOLS = /[\s・･.,，、。:：;；'"“”‘’`´()（）［］\[\]{}｛｝「」『』【】<>〈〉《》/／\\|＿_~〜～!！?？*＊#＃&＆+＋=＝@＠^]/g;

/** NFKC で全角半角をそろえ、空白を 1 つにまとめる（表示用） */
export function cleanName(name) {
  return String(name ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** 承認済みの名前と照合するためのキー */
export function looseKey(name) {
  return cleanName(name).toLowerCase().replace(DASHES, 'ー').replace(/\s+/g, '');
}

/**
 * 候補探し用の正規化キー。
 * 例: "医療法人社団 健康会 山田ｸﾘﾆｯｸ" → "山田クリニック"
 *     "（株）さくら調剤薬局" → "さくら"
 * @param {string} name
 */
export function providerKey(name) {
  let s = cleanName(name).toLowerCase().replace(DASHES, 'ー');
  let removedCorp = false;

  // 先頭・末尾の法人の種類や略称を、なくなるまで繰り返し取り除く
  for (let changed = true; changed;) {
    changed = false;
    s = s.trim();
    for (const w of [...CORP_WORDS, ...CORP_ABBR]) {
      if (s.startsWith(w)) { s = s.slice(w.length); changed = true; removedCorp = true; break; }
      if (s.endsWith(w)) { s = s.slice(0, -w.length); changed = true; removedCorp = true; break; }
    }
  }
  s = s.trim();

  // 「医療法人社団 健康会 山田クリニック」の「健康会」のような法人名を除く
  if (removedCorp) {
    const tokens = s.split(' ');
    if (tokens.length >= 2 && /会$/.test(tokens[0]) && tokens.slice(1).join('').length >= 2) {
      s = tokens.slice(1).join(' ');
    }
  }

  s = s.replace(SYMBOLS, '');
  for (const w of SUFFIX_WORDS) {
    if (s.endsWith(w) && s.length > w.length) { s = s.slice(0, -w.length); break; }
  }
  return foldKana(s);
}

const SMALL_KANA = { ァ: 'ア', ィ: 'イ', ゥ: 'ウ', ェ: 'エ', ォ: 'オ', ッ: 'ツ', ャ: 'ヤ', ュ: 'ユ', ョ: 'ヨ', ヮ: 'ワ', ヵ: 'カ', ヶ: 'ケ' };

/**
 * 比較用にかなの違いを吸収する。ひらがな→カタカナ、小さい字→大きい字。
 * OCR が「ッ」を「ツ」と読むような揺れに強くするため。
 */
function foldKana(s) {
  return s
    .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => SMALL_KANA[c]);
}

const PHARMACY_RE = /薬局|調剤|ドラッグ|薬店|薬品/;
const MEDICAL_RE = /病院|医院|クリニック|診療所|科|接骨院|整骨院|治療院|鍼灸|医療センター/;
const SPECIALTY_RE = /(心療内|循環器内|消化器内|呼吸器内|脳神経外|整形外|形成外|耳鼻咽喉|小児|産婦人|婦人|皮膚|泌尿器|精神|眼|歯|内|外)科/g;

/** 'pharmacy'（薬局など）| 'medical'（病院など）| 'unknown' */
export function facilityType(name) {
  const s = cleanName(name);
  if (PHARMACY_RE.test(s)) return 'pharmacy';
  if (MEDICAL_RE.test(s)) return 'medical';
  return 'unknown';
}

function specialties(name) {
  return new Set([...cleanName(name).matchAll(SPECIALTY_RE)].map((m) => m[1]));
}

/** 文字 2-gram の集合 */
function bigrams(s) {
  const chars = [...s];
  if (chars.length < 2) return chars.length ? [chars[0]] : [];
  const out = [];
  for (let i = 0; i < chars.length - 1; i++) out.push(chars[i] + chars[i + 1]);
  return out;
}

/**
 * 2 つの名前の類似度（0〜1）。
 *  - 正規化キーが同じ: 1
 *  - 薬局と病院のように種類が違う、または診療科が違う: 最大 0.4
 *  - 片方がもう片方を含む（短い方が 3 文字以上）: 0.9
 *  - それ以外: 2-gram の Dice 係数
 */
export function nameSimilarity(a, b) {
  const ka = providerKey(a);
  const kb = providerKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const raw = rawSimilarity(ka, kb);
  const ta = facilityType(a);
  const tb = facilityType(b);
  if (ta !== 'unknown' && tb !== 'unknown' && ta !== tb) return Math.min(raw, 0.4);
  const sa = specialties(a);
  const sb = specialties(b);
  if (sa.size && sb.size && ![...sa].some((x) => sb.has(x))) return Math.min(raw, 0.4);
  return raw;
}

function rawSimilarity(ka, kb) {
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if ([...short].length >= 3 && long.includes(short)) return 0.9;
  const ga = bigrams(ka);
  const gb = bigrams(kb);
  if (!ga.length || !gb.length) return 0;
  const counts = new Map();
  for (const g of ga) counts.set(g, (counts.get(g) ?? 0) + 1);
  let overlap = 0;
  for (const g of gb) {
    const c = counts.get(g) ?? 0;
    if (c > 0) { overlap++; counts.set(g, c - 1); }
  }
  return (2 * overlap) / (ga.length + gb.length);
}

/** 病院の表示名と別名をすべて返す */
export function providerNames(provider) {
  return [provider.name, ...(provider.aliases ?? [])].filter(Boolean);
}

/** 2 つの病院（別名を含む）の最大類似度 */
export function providerSimilarity(p1, p2) {
  let best = 0;
  for (const a of providerNames(p1)) {
    for (const b of providerNames(p2)) {
      best = Math.max(best, nameSimilarity(a, b));
      if (best === 1) return 1;
    }
  }
  return best;
}

/** 2 つの病院が「別の病院」と判定済みか */
export function isMarkedNotSame(p1, p2) {
  return (p1.notSameAs ?? []).includes(p2.id) || (p2.notSameAs ?? []).includes(p1.id);
}

export const DEFAULT_MERGE_THRESHOLD = 0.7;

/**
 * 「同じ病院かも」の候補を探す。
 * @param {Array} providers
 * @param {number} threshold
 * @returns {{a: object, b: object, score: number}[]} 類似度の高い順
 */
export function findMergeCandidates(providers, threshold = DEFAULT_MERGE_THRESHOLD) {
  const out = [];
  for (let i = 0; i < providers.length; i++) {
    for (let j = i + 1; j < providers.length; j++) {
      const a = providers[i];
      const b = providers[j];
      if (isMarkedNotSame(a, b)) continue;
      const score = providerSimilarity(a, b);
      if (score >= threshold) out.push({ a, b, score });
    }
  }
  return out.sort((x, y) => y.score - x.score || x.a.name.localeCompare(y.a.name, 'ja'));
}

/**
 * 入力された名前と似ている既存の病院（登録画面の候補表示用）。
 * @returns {{provider: object, score: number}[]}
 */
export function suggestProviders(name, providers, { threshold = 0.5, limit = 5 } = {}) {
  if (!cleanName(name)) return [];
  return providers
    .map((provider) => ({
      provider,
      score: Math.max(...providerNames(provider).map((n) => nameSimilarity(name, n))),
    }))
    .filter((x) => x.score >= threshold)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

/**
 * 承認済みの名寄せ（表示名・別名との完全一致）で病院を探す。
 * 正規化キーが同じだけの「似ている」病院には自動で寄せない。
 * @returns {object|null}
 */
export function resolveProvider(name, providers) {
  const key = looseKey(name);
  if (!key) return null;
  for (const p of providers) {
    if (providerNames(p).some((n) => looseKey(n) === key)) return p;
  }
  return null;
}

/** 別名を重複なく追加した配列を返す（表示名と同じものは入れない） */
export function addAlias(provider, alias) {
  const name = cleanName(alias);
  if (!name) return provider.aliases ?? [];
  const keys = new Set(providerNames(provider).map(looseKey));
  if (keys.has(looseKey(name))) return provider.aliases ?? [];
  return [...(provider.aliases ?? []), name];
}

/**
 * 2 つの病院を統合する。removeId の登録は keepId に付け替える。
 * @param {{providers: Array, entries: Array}} state
 * @returns {{providers: Array, entries: Array}}
 */
export function mergeProviders(state, keepId, removeId) {
  if (keepId === removeId) return state;
  const keep = state.providers.find((p) => p.id === keepId);
  const remove = state.providers.find((p) => p.id === removeId);
  if (!keep || !remove) throw new Error('統合する病院が見つかりません');

  let merged = { ...keep, aliases: [...(keep.aliases ?? [])] };
  for (const n of providerNames(remove)) merged = { ...merged, aliases: addAlias(merged, n) };
  merged.notSameAs = [...new Set([...(keep.notSameAs ?? []), ...(remove.notSameAs ?? [])])]
    .filter((id) => id !== keepId && id !== removeId);

  const providers = state.providers
    .filter((p) => p.id !== removeId)
    .map((p) => {
      if (p.id === keepId) return merged;
      if ((p.notSameAs ?? []).includes(removeId)) {
        return { ...p, notSameAs: [...new Set(p.notSameAs.map((id) => (id === removeId ? keepId : id)))] };
      }
      return p;
    });
  const entries = state.entries.map((e) => (e.providerId === removeId ? { ...e, providerId: keepId } : e));
  return { providers, entries };
}

/**
 * 病院を分割する。指定した登録を新しい病院に移す。
 * 元の病院から、新しい名前と同じ別名を外し、2 つを「別の病院」として記録する。
 * @returns {{providers: Array, entries: Array, newProvider: object}}
 */
export function splitProvider(state, providerId, entryIds, newName, newId) {
  const original = state.providers.find((p) => p.id === providerId);
  if (!original) throw new Error('分割する病院が見つかりません');
  const name = cleanName(newName);
  if (!name) throw new Error('新しい病院名を入力してください');
  const ids = new Set(entryIds);
  if (ids.size === 0) throw new Error('移す登録を選んでください');
  const existing = resolveProvider(name, state.providers.filter((p) => p.id !== providerId));
  if (existing) throw new Error(`「${existing.name}」がすでにあります。統合を使ってください`);

  const newKey = looseKey(name);
  const originalKeys = new Set(providerNames(original).map(looseKey));
  let newProvider = { id: newId, name, aliases: [], notSameAs: [providerId] };
  for (const e of state.entries) {
    if (ids.has(e.id) && e.providerId === providerId && e.rawName && !originalKeys.has(looseKey(e.rawName))) {
      newProvider = { ...newProvider, aliases: addAlias(newProvider, e.rawName) };
    }
  }
  const movedKeys = new Set(providerNames(newProvider).map(looseKey));
  const updatedOriginal = {
    ...original,
    aliases: (original.aliases ?? []).filter((a) => !movedKeys.has(looseKey(a)) && looseKey(a) !== newKey),
    notSameAs: [...new Set([...(original.notSameAs ?? []), newId])],
  };
  const providers = [...state.providers.map((p) => (p.id === providerId ? updatedOriginal : p)), newProvider];
  const entries = state.entries.map((e) => (ids.has(e.id) && e.providerId === providerId ? { ...e, providerId: newId } : e));
  return { providers, entries, newProvider };
}

/** 2 つの病院を「別の病院」として記録する */
export function markNotSame(providers, idA, idB) {
  return providers.map((p) => {
    if (p.id === idA) return { ...p, notSameAs: [...new Set([...(p.notSameAs ?? []), idB])] };
    if (p.id === idB) return { ...p, notSameAs: [...new Set([...(p.notSameAs ?? []), idA])] };
    return p;
  });
}
