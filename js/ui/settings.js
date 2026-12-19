// 設定画面：家族、病院の名寄せ、バックアップ、オフライン準備、サンプル、全削除。
import {
  state, addPerson, renamePerson, deletePerson, mergeProviders, renameProvider, removeAlias,
  splitProvider, markNotSame, importBackup, deleteAllData, startSample, endSample, requestPersistence,
} from '../store.js';
import { h, clear, toast, openDialog, confirmDialog, uniqueId, downloadText } from './dom.js';
import { copyText } from './clipboard.js';
import { findMergeCandidates } from '../core/normalize.js';
import { serializeBackup, parseBackup } from '../core/backup.js';
import { formatYen } from '../core/money.js';
import { formatDate, todayIso } from '../core/dates.js';
import { categoryLabel } from '../core/aggregate.js';
import { prefetchOcrAssets, isOcrCached } from '../ocr.js';

export const APP_VERSION = '1.0.0';

const countBy = (list, key) => {
  const m = new Map();
  for (const x of list) m.set(x[key], (m.get(x[key]) ?? 0) + 1);
  return m;
};

// ── 家族 ─────────────────────────────────────────────
function peopleSection() {
  const counts = countBy(state.data.entries, 'personId');
  const inputId = uniqueId('new-person');
  const input = h('input', { type: 'text', id: inputId, placeholder: '例: 本人、妻、長男（ニックネーム可）', autocomplete: 'off' });
  const add = async () => {
    try {
      const p = await addPerson(input.value);
      toast(`「${p.name}」を追加しました`);
    } catch (err) { toast(err.message, { type: 'warn' }); }
  };
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });

  return h('section', { class: 'card', id: 'settings-people', 'aria-labelledby': 'people-title' },
    h('h2', { id: 'people-title', text: '使った人（家族）' }),
    h('p', { class: 'hint', text: '医療を受けた人です。生計を一にする家族の分もまとめて控除できます。' }),
    state.data.people.length
      ? h('ul', { class: 'list-plain' }, state.data.people.map((p) => h('li', {},
        h('span', { class: 'grow' }, p.name, h('span', { class: 'acc-sub', text: `${counts.get(p.id) ?? 0}件` })),
        h('button', { type: 'button', class: 'btn btn-small', text: '名前を変更', on: { click: () => editPersonDialog(p) } }),
        h('button', { type: 'button', class: 'btn btn-small btn-danger-outline', text: '削除', on: { click: () => deletePersonDialog(p, counts.get(p.id) ?? 0) } }))))
      : h('p', { class: 'hint', text: 'まだ登録されていません。' }),
    h('div', { class: 'field' },
      h('label', { for: inputId, text: '人を追加' }),
      h('div', { class: 'input-with-btn' }, input, h('button', { type: 'button', class: 'btn btn-primary', text: '追加', on: { click: add } }))),
  );
}

function editPersonDialog(person) {
  const id = uniqueId('person-name');
  const input = h('input', { type: 'text', id, value: person.name, autocomplete: 'off' });
  const save = h('button', { type: 'button', class: 'btn btn-primary', text: '保存' });
  const d = openDialog({ title: '名前を変更', body: h('div', { class: 'field' }, h('label', { for: id, text: '名前' }), input), actions: [save] });
  save.addEventListener('click', async () => {
    try { await renamePerson(person.id, input.value); toast('変更しました'); d.close('ok'); } catch (err) { toast(err.message, { type: 'warn' }); }
  });
  input.focus();
}

function deletePersonDialog(person, count) {
  const others = state.data.people.filter((p) => p.id !== person.id);
  if (!count) {
    confirmDialog({ title: `「${person.name}」を削除しますか？`, message: '登録はありません。', okLabel: '削除する', danger: true })
      .then(async (ok) => { if (ok) { await deletePerson(person.id); toast('削除しました'); } });
    return;
  }
  const name = uniqueId('del-person');
  const radios = [
    ...others.map((p, i) => h('label', { class: 'check-row' }, h('input', { type: 'radio', name, value: p.id, checked: i === 0 }), `${p.name} に付け替える`)),
    h('label', { class: 'check-row' }, h('input', { type: 'radio', name, value: '', checked: !others.length }), `登録 ${count} 件も一緒に削除する`),
  ];
  const ok = h('button', { type: 'button', class: 'btn btn-danger', text: '削除する' });
  const d = openDialog({
    title: `「${person.name}」を削除`,
    body: [h('p', { text: `この人の登録が ${count} 件あります。どうしますか？` }), h('fieldset', {}, h('legend', { text: '登録の扱い' }), radios)],
    actions: [ok],
  });
  ok.addEventListener('click', async () => {
    const target = d.dialog.querySelector(`input[name="${name}"]:checked`)?.value ?? '';
    await deletePerson(person.id, target || null);
    toast('削除しました');
    d.close('ok');
  });
}

// ── 病院の名寄せ ───────────────────────────────────────
function providersSection() {
  const counts = countBy(state.data.entries, 'providerId');
  const candidates = findMergeCandidates(state.data.providers);
  const providers = [...state.data.providers].sort((a, b) => a.name.localeCompare(b.name, 'ja'));

  return h('section', { class: 'card', id: 'settings-providers', 'aria-labelledby': 'providers-title' },
    h('h2', { id: 'providers-title', text: '病院・薬局の名寄せ' }),
    h('p', { class: 'hint', text: '表記の違う同じ病院を 1 つにまとめます。まとめた名前は覚えておき、次からは自動で同じ病院に入れます。' }),
    candidates.length ? h('h3', { text: `「同じ病院かも」の候補（${candidates.length}件）` }) : null,
    candidates.map(({ a, b, score }) => h('div', { class: 'candidate' },
      h('div', { class: 'names' }, `${a.name}（${counts.get(a.id) ?? 0}件）`, h('br'), `${b.name}（${counts.get(b.id) ?? 0}件）`),
      h('p', { class: 'hint', text: `似ている度合い: ${Math.round(score * 100)}%` }),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-small', text: '同じ病院（まとめる）', on: { click: () => mergeDialog(a, b) } }),
        h('button', {
          type: 'button', class: 'btn btn-small', text: '別の病院',
          on: { click: async () => { await markNotSame(a.id, b.id); toast('別の病院として記録しました'); } },
        })))),
    h('h3', { text: '病院・薬局の一覧' }),
    providers.length
      ? h('ul', { class: 'list-plain' }, providers.map((p) => h('li', {},
        h('span', { class: 'grow' }, p.name, h('span', { class: 'acc-sub', text: `${counts.get(p.id) ?? 0}件${p.aliases?.length ? `・別名 ${p.aliases.length}` : ''}` })),
        h('button', { type: 'button', class: 'btn btn-small', text: '詳細', on: { click: () => providerDialog(p.id) } }))))
      : h('p', { class: 'hint', text: 'まだ登録されていません。' }),
  );
}

function mergeDialog(a, b) {
  const counts = countBy(state.data.entries, 'providerId');
  const [keep, remove] = (counts.get(a.id) ?? 0) >= (counts.get(b.id) ?? 0) ? [a, b] : [b, a];
  const name = uniqueId('keep-name');
  const ok = h('button', { type: 'button', class: 'btn btn-primary', text: 'まとめる' });
  const d = openDialog({
    title: '同じ病院としてまとめる',
    body: [
      h('fieldset', {}, h('legend', { text: '残す名前（明細書に載る名前）' }),
        [keep, remove].map((p, i) => h('label', { class: 'check-row' }, h('input', { type: 'radio', name, value: p.name, checked: i === 0 }), p.name))),
      h('p', { class: 'hint', text: 'もう一方の名前は別名として残り、次からその名前で読み取っても自動でこの病院に入ります。あとから「詳細」で分けることもできます。' }),
    ],
    actions: [ok],
  });
  ok.addEventListener('click', async () => {
    const keepName = d.dialog.querySelector(`input[name="${name}"]:checked`)?.value ?? keep.name;
    await mergeProviders(keep.id, remove.id, keepName);
    toast('まとめました');
    d.close('ok');
  });
}

function providerDialog(providerId) {
  const p = state.data.providers.find((x) => x.id === providerId);
  if (!p) return;
  const entries = state.data.entries.filter((e) => e.providerId === p.id).sort((x, y) => (x.date ?? '').localeCompare(y.date ?? ''));
  const personName = (id) => state.data.people.find((x) => x.id === id)?.name ?? '（未設定）';
  const nameId = uniqueId('prov-name');
  const nameInput = h('input', { type: 'text', id: nameId, value: p.name, autocomplete: 'off' });
  const others = state.data.providers.filter((x) => x.id !== p.id).sort((x, y) => x.name.localeCompare(y.name, 'ja'));
  const mergeId = uniqueId('merge-target');
  const mergeSelect = h('select', { id: mergeId }, h('option', { value: '', text: '選んでください' }), others.map((x) => h('option', { value: x.id, text: x.name })));
  const splitNameId = uniqueId('split-name');
  const splitName = h('input', { type: 'text', id: splitNameId, autocomplete: 'off', placeholder: '分けた先の病院名' });
  const checks = entries.map((e) => h('input', { type: 'checkbox', value: e.id }));

  let d;
  const body = [
    h('div', { class: 'field' },
      h('label', { for: nameId, text: '表示名（明細書に載る名前）' }),
      h('div', { class: 'input-with-btn' }, nameInput, h('button', {
        type: 'button', class: 'btn', text: '変更',
        on: { click: async () => { try { await renameProvider(p.id, nameInput.value); toast('変更しました'); d.close('ok'); } catch (err) { toast(err.message, { type: 'warn' }); } } },
      }))),
    h('h3', { text: '別名（この名前で読み取ったら自動でこの病院に入ります）' }),
    p.aliases?.length
      ? h('ul', { class: 'list-plain' }, p.aliases.map((a) => h('li', {},
        h('span', { class: 'grow', text: a }),
        h('button', {
          type: 'button', class: 'btn btn-small', text: '外す', 'aria-label': `別名「${a}」を外す`,
          on: { click: async () => { await removeAlias(p.id, a); toast('別名を外しました'); d.close('ok'); } },
        }))))
      : h('p', { class: 'hint', text: '別名はありません。' }),
    others.length ? [
      h('h3', { text: 'ほかの病院にまとめる' }),
      h('div', { class: 'field' },
        h('label', { for: mergeId, text: 'まとめ先' }),
        h('div', { class: 'input-with-btn' }, mergeSelect, h('button', {
          type: 'button', class: 'btn', text: 'まとめる',
          on: {
            click: async () => {
              const target = others.find((x) => x.id === mergeSelect.value);
              if (!target) { toast('まとめ先を選んでください', { type: 'warn' }); return; }
              const ok = await confirmDialog({ title: 'まとめますか？', message: `「${p.name}」の登録 ${entries.length} 件を「${target.name}」にまとめます。`, okLabel: 'まとめる' });
              if (!ok) return;
              await mergeProviders(target.id, p.id);
              toast('まとめました');
              d.close('ok');
            },
          },
        }))),
    ] : null,
    entries.length ? [
      h('h3', { text: '登録を別の病院に分ける' }),
      h('p', { class: 'hint', text: '違う病院が混ざっている場合は、移す登録を選んで新しい病院名を入力します。' }),
      h('ul', { class: 'list-plain' }, entries.map((e, i) => h('li', {}, h('label', { class: 'check-row grow' }, checks[i],
        h('span', {}, `${formatDate(e.date)}　${formatYen(e.amount)}円`, h('span', { class: 'acc-sub', text: `${personName(e.personId)}・${categoryLabel(e.category)}${e.rawName && e.rawName !== p.name ? `・元の表記「${e.rawName}」` : ''}` })))))),
      h('div', { class: 'field' },
        h('label', { for: splitNameId, text: '新しい病院名' }),
        h('div', { class: 'input-with-btn' }, splitName, h('button', {
          type: 'button', class: 'btn', text: '分ける',
          on: {
            click: async () => {
              const ids = checks.filter((c) => c.checked).map((c) => c.value);
              try {
                await splitProvider(p.id, ids, splitName.value);
                toast('分けました');
                d.close('ok');
              } catch (err) { toast(err.message, { type: 'warn' }); }
            },
          },
        }))),
    ] : null,
  ];
  d = openDialog({ title: p.name, body, className: 'dialog-full' });
}

// ── バックアップ ───────────────────────────────────────
function exportBackupDialog() {
  const text = serializeBackup(state.data);
  const ta = h('textarea', { class: 'text-view', readonly: true, value: text, 'aria-label': 'バックアップの内容（JSON）' });
  openDialog({
    title: 'バックアップを書き出す',
    className: 'dialog-wide',
    body: [
      h('p', { class: 'notice notice-warn', text: 'バックアップには家族の医療に関する情報が含まれます。保存先（メモアプリ、クラウドなど）の扱いに注意してください。写真は含まれません。' }),
      h('p', { class: 'hint', text: `人 ${state.data.people.length}・病院 ${state.data.providers.length}・登録 ${state.data.entries.length} 件` }),
      ta,
    ],
    actions: [
      h('button', { type: 'button', class: 'btn', text: 'ファイルに保存', on: { click: () => { if (!downloadText(`iryohi_backup_${todayIso()}.json`, text, 'application/json')) toast('保存できませんでした。コピーを使ってください', { type: 'warn' }); } } }),
      h('button', { type: 'button', class: 'btn btn-primary', text: 'コピー', on: { click: () => copyText(text, { label: 'バックアップ' }) } }),
    ],
  });
}

function importBackupDialog() {
  const taId = uniqueId('backup-in');
  const ta = h('textarea', { id: taId, class: 'text-view', placeholder: 'ここにバックアップの内容（{ から始まる文字）を貼り付けます', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
  const fileInput = h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'バックアップのファイルを選ぶ' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { toast('ファイルが大きすぎます', { type: 'warn' }); return; }
    ta.value = await f.text();
  });
  const result = h('div', { 'aria-live': 'polite' });
  const check = h('button', { type: 'button', class: 'btn btn-primary', text: '内容を確認' });
  const d = openDialog({
    title: 'バックアップを読み込む',
    className: 'dialog-full',
    body: [
      h('div', { class: 'field' }, h('label', { for: taId, text: 'バックアップの内容' }), ta),
      h('label', { class: 'btn btn-small file-btn' }, 'ファイルから読み込む', fileInput),
      result,
    ],
    actions: [check],
  });

  check.addEventListener('click', () => {
    const parsed = parseBackup(ta.value);
    if (!parsed.ok) {
      result.replaceChildren(h('p', { class: 'notice notice-warn', text: parsed.error }));
      return;
    }
    const { counts, skipped, exportedAt } = parsed;
    const when = exportedAt ? new Date(exportedAt).toLocaleString('ja-JP') : '不明';
    const merge = h('button', { type: 'button', class: 'btn btn-primary btn-block', text: '今のデータに統合する' });
    const overwrite = h('button', { type: 'button', class: 'btn btn-danger btn-block', text: '今のデータを消して上書きする' });
    result.replaceChildren(h('div', { class: 'card stack' },
      h('p', {}, h('strong', { text: '読み込める内容' })),
      h('p', { text: `人 ${counts.people} ・ 病院 ${counts.providers} ・ 登録 ${counts.entries} 件（書き出し: ${when}）` }),
      skipped ? h('p', { class: 'notice notice-warn', text: `壊れていて読み込めない項目が ${skipped} 件あります（読み込まずに飛ばします）。` }) : null,
      h('p', { class: 'hint', text: `今のデータ: 人 ${state.data.people.length} ・ 病院 ${state.data.providers.length} ・ 登録 ${state.data.entries.length} 件` }),
      h('p', { class: 'hint', text: '統合: 今のデータに足します。同じ登録は新しい方を残し、同じ名前の人・病院は 1 つにまとめます。' }),
      merge, overwrite));
    merge.addEventListener('click', async () => {
      const stats = await importBackup(parsed.data, 'merge');
      toast(`統合しました（追加 ${stats.addedEntries} 件・更新 ${stats.updatedEntries} 件）`);
      d.close('ok');
    });
    overwrite.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: '上書きしますか？',
        message: [`今のデータ（登録 ${state.data.entries.length} 件）はすべて消え、バックアップの内容（登録 ${counts.entries} 件）に置き換わります。`, '元に戻せません。'],
        okLabel: '上書きする', danger: true,
      });
      if (!ok) return;
      await importBackup(parsed.data, 'overwrite');
      toast('上書きしました');
      d.close('ok');
    });
  });
}

function dataSection() {
  const sample = state.mode === 'sample';
  return h('section', { class: 'card stack', id: 'settings-data', 'aria-labelledby': 'data-title' },
    h('h2', { id: 'data-title', text: 'データの管理' }),
    h('p', { class: 'hint', text: 'データはこの端末のブラウザの中だけにあります。機種変更やブラウザのデータ消去に備えて、ときどきバックアップしてください。' }),
    sample ? h('p', { class: 'notice notice-info', text: 'サンプル表示中は、サンプルのデータが対象です。' }) : null,
    h('button', { type: 'button', class: 'btn btn-block', text: 'バックアップを書き出す（コピー）', on: { click: exportBackupDialog } }),
    h('button', { type: 'button', class: 'btn btn-block', text: 'バックアップを読み込む（貼り付け）', on: { click: importBackupDialog } }),
  );
}

function offlineSection() {
  const status = h('p', { class: 'hint', 'aria-live': 'polite', text: '確認中…' });
  isOcrCached().then((ok) => { status.textContent = ok ? '準備済み：オフラインでも写真を読み取れます。' : '未準備：初めて写真を読み取るときに自動で取得します（約 6MB）。'; });
  const btn = h('button', { type: 'button', class: 'btn btn-block', text: '文字認識のデータを今すぐ取得する' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await prefetchOcrAssets((done, total) => { status.textContent = `取得中… ${done}/${total}`; });
      status.textContent = (await isOcrCached()) ? '準備済み：オフラインでも写真を読み取れます。' : '取得しました（オフライン用の保存は、アプリをホーム画面から開き直すと有効になる場合があります）。';
    } catch (err) {
      status.textContent = `取得できませんでした：${err.message}`;
    } finally {
      btn.disabled = false;
    }
  });
  const persist = h('p', { class: 'hint', 'aria-live': 'polite' });
  const persistBtn = h('button', {
    type: 'button', class: 'btn btn-block', text: 'データを消されにくくする',
    on: {
      click: async () => {
        const r = await requestPersistence();
        persist.textContent = r ? '設定しました：ブラウザがデータを自動で消しにくくなりました。' : 'このブラウザでは設定できませんでした。ホーム画面に追加して使い、バックアップも取ってください。';
      },
    },
  });
  return h('section', { class: 'card stack', 'aria-labelledby': 'offline-title' },
    h('h2', { id: 'offline-title', text: 'オフライン・保存の設定' }),
    status, btn, persistBtn, persist,
    h('p', { class: 'hint', text: 'iPhone の Safari では、ホーム画面に追加せずに使っていると、しばらく使わない間にデータが消えることがあります。ホーム画面に追加して使ってください。' }));
}

function sampleSection() {
  const sample = state.mode === 'sample';
  return h('section', { class: 'card stack', 'aria-labelledby': 'sample-title' },
    h('h2', { id: 'sample-title', text: 'サンプルデータ' }),
    h('p', { class: 'hint', text: '使い方を試すための架空のデータです。本番のデータとは別の場所に保存するので混ざりません。' }),
    sample
      ? h('button', {
        type: 'button', class: 'btn btn-block btn-primary', text: 'サンプルを終了して削除（本番のデータに戻る）',
        on: { click: async () => { await endSample(); toast('サンプルを削除しました'); } },
      })
      : h('button', {
        type: 'button', class: 'btn btn-block', text: 'サンプルデータで試す',
        on: {
          click: async () => {
            const ok = await confirmDialog({ title: 'サンプルデータで試しますか？', message: ['サンプル表示に切り替えます。本番のデータはそのまま残ります。', '画面上部の「終了して削除」でいつでも戻れます。'], okLabel: '試す' });
            if (ok) { await startSample(); toast('サンプルを入れました'); }
          },
        },
      }));
}

function dangerSection() {
  const sample = state.mode === 'sample';
  if (sample) return null;
  return h('section', { class: 'card stack', 'aria-labelledby': 'danger-title' },
    h('h2', { id: 'danger-title', text: '全データを削除' }),
    h('p', { class: 'hint', text: 'この端末に保存したすべての登録・家族・病院を削除します。元に戻せません。' }),
    h('button', {
      type: 'button', class: 'btn btn-block btn-danger-outline', text: '全データを削除…',
      on: {
        click: async () => {
          const { people, providers, entries } = state.data;
          const ok = await confirmDialog({
            title: '全データを削除しますか？',
            message: [
              h('p', { class: 'notice notice-danger', text: `登録 ${entries.length} 件・家族 ${people.length} 人・病院 ${providers.length} 件をすべて削除します。元に戻せません。` }),
              '必要なら、先に「バックアップを書き出す」で保存してください。',
            ],
            okLabel: 'すべて削除する', danger: true,
          });
          if (!ok) return;
          await deleteAllData();
          toast('全データを削除しました');
        },
      },
    }));
}

function aboutSection() {
  return h('section', { class: 'card', 'aria-labelledby': 'about-title' },
    h('h2', { id: 'about-title', text: 'このアプリについて' }),
    h('ul', {},
      h('li', { text: 'データ（文字だけ）はこの端末の中に保存します。外部には送信しません。' }),
      h('li', { text: '写真は文字の読み取りにだけ使い、保存しません。' }),
      h('li', { text: '控除額は目安です。最終的な判断は国税庁の最新の案内や税務署で確認してください。' }),
      h('li', { text: '文字の読み取り（OCR）は間違えることがあります。必ず目で確認してください。' })),
    h('p', { class: 'hint', text: `バージョン ${APP_VERSION}・文字認識: Tesseract.js（Apache License 2.0）` }));
}

export function renderSettings(root, { onBack, focus } = {}) {
  clear(root);
  root.append(...[
    h('div', { class: 'settings-header' },
      h('button', { type: 'button', class: 'btn btn-small', text: '← 戻る', on: { click: onBack } }),
      h('h1', { text: '設定' })),
    peopleSection(),
    providersSection(),
    dataSection(),
    offlineSection(),
    sampleSection(),
    dangerSection(),
    aboutSection(),
  ].filter(Boolean));
  if (focus) root.querySelector(`#settings-${focus}`)?.scrollIntoView({ block: 'start' });
}
