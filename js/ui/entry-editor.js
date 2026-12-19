// 登録の確認・修正画面（新規・OCR の確認・編集・交通費）。
// 画像はこの画面を開いている間だけ表示し、閉じたら ObjectURL を破棄する。
import {
  state, saveEntry, deleteEntry, addPerson, planProvider, validateEntryInput,
} from '../store.js';
import { h, openDialog, confirmDialog, toast, uniqueId } from './dom.js';
import { CATEGORIES, CATEGORY_KEYS } from '../core/aggregate.js';
import { suggestProviders, cleanName, resolveProvider } from '../core/normalize.js';
import { findDuplicates } from '../core/duplicates.js';
import { parseYen, formatYen } from '../core/money.js';
import { todayIso, formatDate } from '../core/dates.js';

const TRANSPORT_MEANS = ['電車', 'バス', 'タクシー', 'その他'];
const ADD_PERSON = '__add__';

function yenField(id, value) {
  return h('div', { class: 'yen-input' }, h('input', {
    type: 'text', id, inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'next',
    value: value === null || value === undefined || value === '' ? '' : formatYen(value),
  }));
}

function checkBadge() {
  return h('span', { class: 'badge badge-check', text: '要確認' });
}

/**
 * @param {{kind?: 'receipt'|'transport', entry?: object|null,
 *   ocr?: {file: Blob, result: object|null, text: string, error: string|null}|null,
 *   queue?: {index: number, total: number}|null}} opts
 * @returns {Promise<'saved'|'skipped'|'cancelled'|'deleted'>}
 */
export function openEntryEditor({ kind = 'receipt', entry = null, ocr = null, queue = null } = {}) {
  const isTransport = (entry?.kind ?? kind) === 'transport';
  const data = state.data;
  const ocrResult = ocr?.result ?? null;
  const needsCheck = new Set(ocrResult?.needsCheck ?? []);

  return new Promise((resolve) => {
    let outcome = 'cancelled';
    let objectUrl = null;
    let selectedProviderId = entry?.providerId ?? null;
    const ids = {
      person: uniqueId('person'), date: uniqueId('date'), provider: uniqueId('provider'), amount: uniqueId('amount'),
      reimbursed: uniqueId('reimbursed'), memo: uniqueId('memo'), storage: uniqueId('storage'),
      means: uniqueId('means'), section: uniqueId('section'),
    };
    const errorEls = {};
    const errorEl = (key) => (errorEls[key] = h('div', { class: 'error-text', id: `${ids[key] ?? key}-error`, 'aria-live': 'polite' }));

    // ── 画像（OCR のときだけ） ──
    const parts = [];
    if (ocr?.file) {
      objectUrl = URL.createObjectURL(ocr.file);
      const fig = h('figure', { class: 'receipt-preview' });
      const img = h('img', { src: objectUrl, alt: '撮影した領収書（保存されません）' });
      img.addEventListener('click', () => fig.classList.toggle('zoomed'));
      fig.append(img, h('figcaption', { text: '画像は保存しません。この画面を閉じると破棄します。タップで拡大・縮小。' }));
      parts.push(fig);
      if (ocr.error) {
        parts.push(h('p', { class: 'notice notice-warn', text: `文字を読み取れませんでした（${ocr.error}）。画像を見ながら手入力してください。` }));
      }
      parts.push(h('p', { class: 'notice notice-info', text: '読み取り結果は間違えることがあります。必ず画像と見比べて確認してください。読み取れなかった項目は空欄です。' }));
      if (ocr.text) {
        parts.push(h('details', { class: 'card' },
          h('summary', { text: '読み取った文字をすべて見る' }),
          h('pre', { class: 'ocr-text', text: ocr.text })));
      }
    }

    // ── 使った人 ──
    const personSelect = h('select', { id: ids.person, 'aria-describedby': `${ids.person}-error` });
    const newPersonInput = h('input', { type: 'text', 'aria-label': '追加する人の名前（ニックネーム可）', placeholder: '名前（ニックネーム可）', autocomplete: 'off' });
    const newPersonBtn = h('button', { type: 'button', class: 'btn', text: '追加' });
    const newPersonRow = h('div', { class: 'input-with-btn', hidden: true }, newPersonInput, newPersonBtn);
    const fillPeople = (selectId) => {
      personSelect.replaceChildren(
        ...state.data.people.map((p) => h('option', { value: p.id, text: p.name })),
        h('option', { value: ADD_PERSON, text: '＋ 新しい人を追加…' }),
      );
      if (selectId) personSelect.value = selectId;
      const showAdd = !state.data.people.length || personSelect.value === ADD_PERSON;
      newPersonRow.hidden = !showAdd;
      if (!state.data.people.length) personSelect.value = ADD_PERSON;
    };
    const initialPerson = entry?.personId
      ?? (data.people.some((p) => p.id === data.settings.lastPersonId) ? data.settings.lastPersonId : data.people[0]?.id);
    fillPeople(initialPerson);
    personSelect.addEventListener('change', () => {
      newPersonRow.hidden = personSelect.value !== ADD_PERSON;
      if (!newPersonRow.hidden) newPersonInput.focus();
      updateDuplicate();
    });
    const doAddPerson = async () => {
      try {
        const p = await addPerson(newPersonInput.value);
        newPersonInput.value = '';
        fillPeople(p.id);
        errorEls.person.textContent = '';
        toast(`「${p.name}」を追加しました`);
      } catch (err) {
        errorEls.person.textContent = err.message;
      }
    };
    newPersonBtn.addEventListener('click', doAddPerson);
    newPersonInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); doAddPerson(); } });

    // ── 日付 ──
    const dateInput = h('input', { type: 'date', id: ids.date, value: entry?.date ?? ocrResult?.date ?? '', required: true, 'aria-describedby': `${ids.date}-error` });
    const todayBtn = h('button', { type: 'button', class: 'btn', text: '今日', on: { click: () => { dateInput.value = todayIso(); dateInput.dispatchEvent(new Event('input')); } } });

    // ── 病院・薬局名 ──
    let initialName = '';
    if (entry) initialName = data.providers.find((p) => p.id === entry.providerId)?.name ?? entry.rawName ?? '';
    else if (ocrResult?.providerName) {
      // 承認済みの名寄せがあれば、その病院に自動で寄せる
      const resolved = resolveProvider(ocrResult.providerName, data.providers);
      initialName = resolved?.name ?? ocrResult.providerName;
      selectedProviderId = resolved?.id ?? null;
    }
    const providerInput = h('input', {
      type: 'text', id: ids.provider, value: initialName, autocomplete: 'off', enterkeyhint: 'next',
      placeholder: isTransport ? '通院先の病院・薬局名' : '例: みどり台クリニック', 'aria-describedby': `${ids.provider}-status ${ids.provider}-error`,
    });
    const chips = h('div', { class: 'chips', 'aria-label': '病院・薬局の候補' });
    const providerStatus = h('div', { class: 'provider-status', id: `${ids.provider}-status`, 'aria-live': 'polite' });

    const usage = new Map();
    for (const e of data.entries) usage.set(e.providerId, (usage.get(e.providerId) ?? 0) + 1);

    const chip = (label, onClick) => h('button', { type: 'button', class: 'chip', text: label, on: { click: onClick } });
    const chooseProvider = (p) => {
      providerInput.value = p.name;
      selectedProviderId = p.id;
      clearCheck('provider');
      updateProvider();
    };
    function updateProvider() {
      const name = cleanName(providerInput.value);
      const list = [];
      if (!name && ocrResult?.providerCandidates?.length > 1) {
        list.push(h('span', { class: 'hint', text: '読み取った候補:' }));
        for (const c of ocrResult.providerCandidates) {
          list.push(chip(c, () => { providerInput.value = c; selectedProviderId = null; updateProvider(); }));
        }
      }
      if (name) {
        const plan = planProvider(name, selectedProviderId);
        const sugg = suggestProviders(name, data.providers).filter((s) => plan.isNew || s.provider.id !== plan.provider.id);
        if (sugg.length) {
          list.push(h('span', { class: 'hint', text: '登録済みの似た名前:' }));
          for (const s of sugg) list.push(chip(s.provider.name, () => chooseProvider(s.provider)));
        }
        providerStatus.textContent = plan.isNew
          ? (sugg.length ? '新しい病院として登録します。同じ病院なら上の候補をタップしてください。' : '新しい病院として登録します。')
          : `登録済みの「${plan.provider.name}」にまとめます。`;
      } else {
        const frequent = [...data.providers].sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0)).slice(0, 6);
        if (frequent.length) {
          list.push(h('span', { class: 'hint', text: 'よく使う病院:' }));
          for (const p of frequent) list.push(chip(p.name, () => chooseProvider(p)));
        }
        providerStatus.textContent = '';
      }
      chips.replaceChildren(...list);
      updateDuplicate();
    }
    providerInput.addEventListener('input', () => { selectedProviderId = null; clearCheck('provider'); updateProvider(); });

    // ── 金額・区分・補填額 ──
    const amountWrap = yenField(ids.amount, entry?.amount ?? ocrResult?.amount ?? '');
    const amountInput = amountWrap.querySelector('input');
    amountInput.setAttribute('aria-describedby', `${ids.amount}-error`);
    const reimbWrap = yenField(ids.reimbursed, entry?.reimbursed ? entry.reimbursed : '');
    const reimbInput = reimbWrap.querySelector('input');
    reimbInput.placeholder = '0';
    reimbInput.setAttribute('aria-describedby', `${ids.reimbursed}-hint ${ids.reimbursed}-error`);
    for (const input of [amountInput, reimbInput]) {
      input.addEventListener('blur', () => {
        const v = parseYen(input.value);
        if (v !== null) input.value = formatYen(v);
      });
    }

    const categoryName = uniqueId('category');
    const initialCategory = entry?.category ?? ocrResult?.category ?? '';
    const categoryInputs = CATEGORY_KEYS.map((key) => h('input', {
      type: 'radio', name: categoryName, value: key, checked: initialCategory === key,
    }));
    const categoryGroup = h('div', { class: 'choice-group' },
      categoryInputs.map((input, i) => h('label', { class: 'choice' }, input, h('span', { text: CATEGORIES[CATEGORY_KEYS[i]] }))));

    // ── 交通費 ──
    // 保存時に NFKC で「：」が「:」になるので両方を受け付ける
    const routeMatch = (entry?.route ?? '').match(/^(電車|バス|タクシー|その他)[:：]\s*(.*)$/);
    const meansSelect = h('select', { id: ids.means }, TRANSPORT_MEANS.map((m) => h('option', { value: m, text: m === 'タクシー' ? 'タクシー（原則対象外）' : m })));
    meansSelect.value = routeMatch?.[1] ?? '電車';
    const sectionInput = h('input', {
      type: 'text', id: ids.section, autocomplete: 'off', placeholder: '例: みどり台駅→あおぞら駅（往復）',
      value: routeMatch ? routeMatch[2] : (entry?.route ?? ''),
    });
    const taxiWarn = h('p', { class: 'notice notice-warn', text: 'タクシー代は原則として医療費控除の対象外です。急な病気や歩くことが難しいなど、やむを得ない場合に限られます。' });
    const updateTaxi = () => { taxiWarn.hidden = meansSelect.value !== 'タクシー'; };
    meansSelect.addEventListener('change', updateTaxi);
    updateTaxi();

    // ── メモ ──
    const memoInput = h('textarea', { id: ids.memo, rows: 2, value: entry?.memo ?? '' });
    const storageInput = h('input', { type: 'text', id: ids.storage, value: entry?.storageMemo ?? '', placeholder: '例: 2026年の医療費ファイル', autocomplete: 'off' });

    // ── 重複の警告 ──
    const dupBox = h('div', { 'aria-live': 'polite' });
    function updateDuplicate() {
      const name = cleanName(providerInput.value);
      const amount = parseYen(amountInput.value);
      if (!dateInput.value || !name || !amount) { dupBox.replaceChildren(); return []; }
      const plan = planProvider(name, selectedProviderId);
      const dups = findDuplicates({
        id: entry?.id, date: dateInput.value, providerId: plan.isNew ? undefined : plan.provider.id, rawName: name, amount,
      }, state.data.entries, state.data.providers);
      if (!dups.length) { dupBox.replaceChildren(); return dups; }
      const who = [...new Set(dups.map((d) => state.data.people.find((p) => p.id === d.personId)?.name ?? '（未設定）'))].join('、');
      dupBox.replaceChildren(h('p', { class: 'notice notice-warn' },
        h('strong', { text: '重複しているかもしれません。' }),
        ` 同じ日付・病院・金額の登録が ${dups.length} 件あります（${who}）。二重に登録していないか確認してください。別の人の分なら問題ありません。`));
      return dups;
    }
    dateInput.addEventListener('input', () => { clearCheck('date'); updateDuplicate(); });
    amountInput.addEventListener('input', () => { clearCheck('amount'); updateDuplicate(); });
    for (const r of categoryInputs) r.addEventListener('change', () => clearCheck('category'));

    // ── 要確認の表示 ──
    const checkBadges = {};
    const labelFor = (key, text, forId) => {
      const label = h(forId ? 'label' : 'span', { class: forId ? null : 'label', for: forId }, text);
      if (needsCheck.has(key)) label.append(checkBadges[key] = checkBadge());
      return label;
    };
    function clearCheck(key) {
      checkBadges[key]?.remove();
      delete checkBadges[key];
    }

    // ── フォーム ──
    const form = h('form', { novalidate: true, class: 'entry-form' },
      parts,
      h('div', { class: 'field' }, labelFor('person', '使った人（医療を受けた人）', ids.person), personSelect, newPersonRow, errorEl('person')),
      h('div', { class: 'field' },
        labelFor('date', isTransport ? '通院した日' : '支払日（受診日）', ids.date),
        h('div', { class: 'input-with-btn' }, dateInput, todayBtn),
        h('p', { class: 'hint', text: '支払った日の年で集計します（12/31 と 1/1 は別の年）。' }),
        errorEl('date')),
      isTransport ? [
        h('p', { class: 'notice notice-info', text: '通院のための電車・バス代は「その他の医療費」として対象になります。領収書がなくても、日付・区間・金額を記録しておきましょう。' }),
        h('div', { class: 'field' }, h('label', { for: ids.means, text: '交通手段' }), meansSelect),
        taxiWarn,
        h('div', { class: 'field' }, h('label', { for: ids.section, text: '区間' }), sectionInput),
      ] : null,
      h('div', { class: 'field' },
        labelFor('provider', isTransport ? '通院先（病院・薬局名）' : '病院・薬局名', ids.provider),
        providerInput, providerStatus, chips, errorEl('provider')),
      h('div', { class: 'field' },
        labelFor('amount', isTransport ? '交通費（往復なら合計）' : '金額（領収額・合計）', ids.amount),
        amountWrap, errorEl('amount')),
      isTransport
        ? h('p', { class: 'hint', text: '区分: その他の医療費' })
        : h('fieldset', { 'aria-describedby': `${categoryName}-error` },
          h('legend', {}, '区分', needsCheck.has('category') ? (checkBadges.category = checkBadge()) : null),
          categoryGroup,
          h('p', { class: 'hint', text: '薬局で処方薬を受け取った場合も「医薬品購入」です。' }),
          errorEls.category = h('div', { class: 'error-text', id: `${categoryName}-error`, 'aria-live': 'polite' })),
      h('div', { class: 'field' },
        h('label', { for: ids.reimbursed, text: '補填される金額（任意）' }),
        reimbWrap,
        h('p', { class: 'hint', id: `${ids.reimbursed}-hint`, text: '生命保険の入院給付金、健康保険の高額療養費・家族療養費など、この医療費を補う目的で受け取るお金。なければ空欄で構いません。' }),
        errorEl('reimbursed')),
      h('div', { class: 'field' }, h('label', { for: ids.memo, text: 'メモ（任意）' }), memoInput),
      h('div', { class: 'field' }, h('label', { for: ids.storage, text: '保管メモ（任意）' }), storageInput,
        h('p', { class: 'hint', text: '領収書は申告期限から 5 年間保管します。しまった場所などを書いておくと便利です。' })),
      dupBox,
    );

    // ── ボタン ──
    const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', text: queue && queue.index < queue.total ? '保存して次へ' : '保存' });
    const actions = [];
    if (entry) {
      actions.push(h('button', {
        type: 'button', class: 'btn btn-danger-outline', text: '削除',
        on: {
          click: async () => {
            const ok = await confirmDialog({ title: 'この登録を削除しますか？', message: `${formatDate(entry.date)}　${initialName}　${formatYen(entry.amount)}円`, okLabel: '削除する', danger: true });
            if (!ok) return;
            await deleteEntry(entry.id);
            toast('削除しました');
            outcome = 'deleted';
            dialog.close('deleted');
          },
        },
      }));
    } else if (ocr) {
      actions.push(h('button', { type: 'button', class: 'btn', text: 'この写真をスキップ', on: { click: () => { outcome = 'skipped'; dialog.close('skipped'); } } }));
    } else {
      actions.push(h('button', { type: 'button', class: 'btn', text: 'キャンセル', on: { click: () => dialog.close('cancel') } }));
    }
    actions.push(saveBtn);

    let title = '手入力で登録';
    if (entry) title = '登録内容の編集';
    else if (ocr) title = queue && queue.total > 1 ? `内容の確認（${queue.index}/${queue.total}）` : '内容の確認';
    else if (isTransport) title = '交通費を登録';

    const dialog = openDialog({
      title,
      body: form,
      actions,
      className: 'dialog-full',
      onClose: () => {
        // 画像を破棄する
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = null;
        form.querySelectorAll('img').forEach((img) => img.removeAttribute('src'));
        resolve(outcome);
      },
    });

    const collect = () => ({
      id: entry?.id,
      kind: isTransport ? 'transport' : 'receipt',
      personId: personSelect.value === ADD_PERSON ? '' : personSelect.value,
      date: dateInput.value,
      providerName: providerInput.value,
      selectedProviderId,
      // 元の表記（OCR で読んだ名前など）。編集で病院名を変えた場合は新しい名前にする
      rawName: entry
        ? (cleanName(providerInput.value) === cleanName(initialName) ? entry.rawName : providerInput.value)
        : (ocrResult?.providerName ?? ''),
      category: isTransport ? 'other' : (categoryInputs.find((r) => r.checked)?.value ?? ''),
      amount: amountInput.value,
      reimbursed: reimbInput.value,
      route: isTransport ? `${meansSelect.value}：${cleanName(sectionInput.value)}` : '',
      memo: memoInput.value,
      storageMemo: storageInput.value,
    });

    const fieldInputs = { person: personSelect, date: dateInput, provider: providerInput, amount: amountInput, reimbursed: reimbInput, category: categoryInputs[0] };

    async function submit(ev) {
      ev?.preventDefault();
      const input = collect();
      const errors = validateEntryInput(input);
      for (const [key, el] of Object.entries(errorEls)) el.textContent = errors[key] ?? '';
      for (const [key, el] of Object.entries(fieldInputs)) {
        if (el && key !== 'category') el.setAttribute('aria-invalid', errors[key] ? 'true' : 'false');
      }
      const firstKey = ['person', 'date', 'provider', 'amount', 'category', 'reimbursed'].find((k) => errors[k]);
      if (firstKey) {
        fieldInputs[firstKey]?.focus();
        fieldInputs[firstKey]?.scrollIntoView({ block: 'center' });
        return;
      }
      if (updateDuplicate().length) {
        const ok = await confirmDialog({ title: '重複しているかもしれません', message: '同じ日付・病院・金額の登録があります。このまま登録しますか？', okLabel: '登録する' });
        if (!ok) return;
      }
      saveBtn.disabled = true;
      try {
        await saveEntry(input);
        toast(entry ? '保存しました' : '登録しました');
        outcome = 'saved';
        dialog.close('saved');
      } catch (err) {
        saveBtn.disabled = false;
        if (err.errors) {
          for (const [key, el] of Object.entries(errorEls)) el.textContent = err.errors[key] ?? '';
        } else {
          toast(`保存できませんでした: ${err.message}`, { type: 'warn', duration: 6000 });
        }
      }
    }
    form.addEventListener('submit', submit);
    saveBtn.addEventListener('click', submit);

    updateProvider();
    updateDuplicate();
  });
}
