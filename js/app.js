// 起動・タブ切り替え・年の切り替え・Service Worker の登録。
import * as store from './store.js';
import { pushLayer, toast } from './ui/dom.js';
import { renderRegister } from './ui/register.js';
import { renderList } from './ui/list.js';
import { renderExport } from './ui/export.js';
import { renderSettings } from './ui/settings.js';

const $ = (id) => document.getElementById(id);
const VIEWS = ['register', 'list', 'export'];
const MIN_YEAR = 2000;

let currentView = 'register';
let settingsOpen = false;
let settingsFocus = null;
let releaseSettingsLayer = null;

function render() {
  const { state } = store;
  if (!state.ready) return;
  const maxYear = new Date().getFullYear() + 1;
  $('year-label').textContent = `${state.year}年`;
  $('year-prev').disabled = state.year <= MIN_YEAR;
  $('year-next').disabled = state.year >= maxYear;
  $('sample-banner').hidden = state.mode !== 'sample';
  document.title = `${state.mode === 'sample' ? '［サンプル］' : ''}医療費一覧 ― 医療費控除の明細づくり`;

  for (const v of VIEWS) {
    const active = !settingsOpen && v === currentView;
    $(`view-${v}`).hidden = !active;
    $(`tab-${v}`).setAttribute('aria-selected', String(active));
    $(`tab-${v}`).tabIndex = active || (settingsOpen && v === currentView) ? 0 : -1;
  }
  $('view-settings').hidden = !settingsOpen;

  if (settingsOpen) {
    renderSettings($('view-settings'), { onBack: () => closeSettings(), focus: settingsFocus });
    settingsFocus = null;
  } else if (currentView === 'register') renderRegister($('view-register'));
  else if (currentView === 'list') renderList($('view-list'), { openSettings });
  else if (currentView === 'export') renderExport($('view-export'));
}

function showView(view) {
  if (settingsOpen) closeSettings({ silent: true });
  currentView = view;
  render();
  window.scrollTo({ top: 0 });
}

function openSettings(focus = null) {
  settingsFocus = focus;
  if (!settingsOpen) {
    settingsOpen = true;
    const layer = { close: () => closeSettings({ fromBack: true }) };
    releaseSettingsLayer = pushLayer(layer);
  }
  render();
  if (!focus) window.scrollTo({ top: 0 });
}

function closeSettings({ silent = false } = {}) {
  if (!settingsOpen) return;
  settingsOpen = false;
  releaseSettingsLayer?.();
  releaseSettingsLayer = null;
  if (!silent) {
    render();
    window.scrollTo({ top: 0 });
  }
}

function setupTabs() {
  const tabs = VIEWS.map((v) => $(`tab-${v}`));
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showView(tab.dataset.view));
    // 矢印キーでタブを移動（キーボード・スイッチ操作向け）
    tab.addEventListener('keydown', (ev) => {
      const d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      ev.preventDefault();
      const next = tabs[(i + d + tabs.length) % tabs.length];
      next.focus();
      showView(next.dataset.view);
    });
  });
}

function setupHeader() {
  $('year-prev').addEventListener('click', () => store.setYear(store.state.year - 1));
  $('year-next').addEventListener('click', () => store.setYear(store.state.year + 1));
  $('open-settings').addEventListener('click', () => openSettings());
  $('end-sample').addEventListener('click', async () => {
    await store.endSample();
    toast('サンプルを削除しました');
  });
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const banner = $('update-banner');
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      const showUpdate = (worker) => {
        if (!worker || !navigator.serviceWorker.controller) return; // 初回のインストールでは出さない
        banner.hidden = false;
        $('apply-update').onclick = () => worker.postMessage('skipWaiting');
      };
      if (reg.waiting) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed') showUpdate(w); });
      });
    } catch {
      // Service Worker が使えなくても、オンラインなら動く
    }
  });
}

async function boot() {
  setupTabs();
  setupHeader();
  setupServiceWorker();
  store.subscribe(render);
  try {
    await store.init();
  } catch (err) {
    const box = $('boot-error');
    box.hidden = false;
    box.textContent = `データを読み込めませんでした：${err.message}。プライベートブラウズでは保存できないことがあります。`;
    return;
  }
  // 保存領域の永続化を求める（対応ブラウザのみ。拒否されても使える）
  store.requestPersistence();
}

boot();
