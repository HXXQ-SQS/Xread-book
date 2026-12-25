/* X · 应用逻辑 */

import * as db from './db.js';
import { createSampleBook } from './sample.js';
import { parseBookFile, countChars, stringHash, uid, cleanTitleFromFile } from './parsers.js';

const DEFAULT_SETTINGS = {
  theme: 'paper',
  font: 'serif',
  fontSize: 19,
  lineHeight: 1.9,
  paraGap: 1.0,
  pageWidth: 680,
  turnMode: 'vertical',
  autoContinue: true,
  tapHideChrome: true,
  lastBookId: null,
  appearance: 'auto',
  shelfLayout: 'desktop',
  brightness: 1,
  landscapeLayout: 'horizontal',
  healthEnabled: false,
  healthReadMinutes: 30,
  healthBanMinutes: 10,
  transferTarget: '',
};

const VALID_THEMES = ['paper', 'sepia', 'mint', 'night'];
const VALID_FONTS = ['serif', 'sans', 'kai'];
const VALID_TURN_MODES = ['vertical', 'horizontal', 'landscape'];
const VALID_APPEARANCES = ['auto', 'light', 'dark'];
const VALID_SHELF_LAYOUTS = ['desktop', 'shelf', 'list', 'grid2', 'grid3'];
const VALID_LANDSCAPE_LAYOUTS = ['vertical', 'horizontal'];
const APPEARANCE_LABELS = { auto: '跟随系统', light: '纸白', dark: '夜幕' };
const SHELF_LAYOUT_LABELS = { desktop: '桌面版', shelf: '书架版', list: '列表', grid2: '宫格 ×2', grid3: '宫格 ×3' };
const READER_BACKGROUND = { paper: '#f7f2e8', sepia: '#f1e4cd', mint: '#e7efe4', night: '#17191a' };
const MAX_IMPORT_BYTES = 80 * 1024 * 1024;
const MAX_SEARCH_HITS = 120;
const FLOW_CHUNK = 240;
const MAX_FLOW_CHAPTERS = 8;      // 视口外保留的连续阅读流章节窗口（滚动时淘汰顶部旧章，保证能一直读到底）
const MAX_VISIBLE_FLOW_CHAPTERS = 64; // 极短章节连续填充首屏时的硬上限，避免 DOM 无限膨胀
const FLOW_APPEND_THRESHOLD = 900; // 距底部多少像素时开始衔接下一章

const COVER_PALETTES = [
  { a: '#8f3e25', b: '#50261b', fg: '#f9ead7' },
  { a: '#345b4a', b: '#1f392f', fg: '#eef1df' },
  { a: '#b07943', b: '#744829', fg: '#fff2dd' },
  { a: '#4a6380', b: '#293a50', fg: '#f2e9da' },
  { a: '#7c3d57', b: '#452338', fg: '#f9e8e1' },
  { a: '#55514b', b: '#292622', fg: '#f2ebde' },
  { a: '#27656a', b: '#173f44', fg: '#e9f1e9' },
  { a: '#9b6b30', b: '#5d3a1d', fg: '#fff1d9' },
];

const state = {
  books: [],
  progress: new Map(),
  currentBook: null,
  currentIndex: 0,
  marks: [],
  activePanel: null,
  settings: { ...DEFAULT_SETTINGS },
  search: { query: '', hits: [], occurrenceCount: 0, blockCount: 0, truncated: false },
  searchTimer: null,
  progressTimer: null,
  settingsTimer: null,
  toastTimer: null,
  renderToken: 0,
  scrollRaf: 0,
  chunkRendering: false,
  lastProgressScale: '',
  lastPercentText: '',
  lastPositionText: '',
  lastTopText: '',
  lastPanelTrigger: null,
  libraryFocus: null,
  importing: false,
  dragDepth: 0,
  flow: { chapters: [], primaryIndex: -1 }, // 连续阅读流中已渲染的章节索引与当前主章节
  flowPrepending: false,
  flowPending: false,
  chromeHidden: false,
  editingNoteId: null,
  pageStep: 0,
  pageSnapTimer: 0,
  suppressTapUntil: 0,
  activeTab: 'library',
  openSettingsSubpage: null,
  settingsTrigger: null,
  settingsBackTimer: 0,
  health: null,
  seekDrag: null,
  seekPercent: 0,
  lastPercentValue: 0,
  lastThumbX: NaN,
  progressTrackWidth: 0,
  lastDimOpacity: '',
  incomingQueue: [],
  incomingBusy: false,
  transfer: { active: false, urls: [], received: 0 },
  selectionMode: false,
  selected: new Set(),
  longPressTimer: 0,
  longPressFired: false,
  pressStart: null,
};

const el = {};

function cacheDom() {
  const id = (value) => document.getElementById(value);
  Object.assign(el, {
    libraryView: id('library-view'),
    readerView: id('reader-view'),
    importBtnTop: id('import-btn-top'),
    importBtn: id('import-btn'),
    importBtnInline: id('import-btn-inline'),
    importBtnEmpty: id('import-btn-empty'),
    continueBtn: id('continue-btn'),
    statBooks: id('stat-books'),
    statChars: id('stat-chars'),
    statProgress: id('stat-progress'),
    libraryCount: id('library-count'),
    bookGrid: id('book-grid'),
    emptyState: id('empty-state'),
    fileInput: id('file-input'),
    dropOverlay: id('drop-overlay'),
    readerBookTitle: id('reader-book-title'),
    readerTopProgress: id('reader-top-progress'),
    readerScroll: id('reader-scroll'),
    chapterIndexLabel: id('chapter-index-label'),
    chapterCountLabel: id('chapter-count-label'),
    chapterTitle: id('chapter-title'),
    chapterBody: id('chapter-body'),
    continuation: id('continuation'),
    priorChapters: id('prior-chapters'),
    legacyReimport: id('legacy-reimport'),
    legacyReimportBtn: id('legacy-reimport-btn'),
    libraryMain: id('library-main'),
    settingsView: id('settings-view'),
    tabbar: id('tabbar'),
    appearanceOptions: id('appearance-options'),
    shelfLayoutOptions: id('shelf-layout-options'),
    transferStart: id('transfer-start'),
    transferOffline: id('transfer-offline'),
    transferHotspot: id('transfer-hotspot'),
    transferSsid: id('transfer-ssid'),
    transferPass: id('transfer-pass'),
    transferHotspotQr: id('transfer-hotspot-qr'),
    transferPanel: id('transfer-panel'),
    transferUrls: id('transfer-urls'),
    transferQr: id('transfer-qr'),
    transferStatus: id('transfer-status'),
    transferStop: id('transfer-stop'),
    transferHint: id('transfer-hint'),
    transferTarget: id('transfer-target'),
    transferSend: id('transfer-send'),
    transferSendStatus: id('transfer-send-status'),
    transferLibraryOpen: id('transfer-library-open'),
    transferLibraryPicker: id('transfer-library-picker'),
    transferLibraryClose: id('transfer-library-close'),
    transferLibrarySelectAll: id('transfer-library-select-all'),
    transferLibrarySend: id('transfer-library-send'),
    transferLibraryList: id('transfer-library-list'),
    brightnessRange: id('brightness-range'),
    brightnessValue: id('brightness-value'),
    settingsRoot: id('settings-root'),
    rootValueAppearance: id('settings-root-value-appearance'),
    rootValueShelf: id('settings-root-value-shelf'),
    rootValueHealth: id('settings-root-value-health'),
    rootValueTransfer: id('settings-root-value-transfer'),
    rootValueFormats: id('settings-root-value-formats'),
    healthEnabledSwitch: id('health-enabled-switch'),
    healthReadMinutes: id('health-read-minutes'),
    healthBanMinutes: id('health-ban-minutes'),
    healthConfigGroup: id('health-config-group'),
    healthStatus: id('health-status'),
    progressThumb: id('book-progress-thumb'),
    dimOverlay: id('dim-overlay'),
    chapterPosition: id('chapter-position'),
    bookProgressBar: id('book-progress-bar'),
    bookProgressTrack: id('book-progress-track'),
    bookPercent: id('book-percent'),
    backBtn: id('back-btn'),
    sheetBackdrop: id('sheet-backdrop'),
    searchInput: id('search-input'),
    searchSummary: id('search-summary'),
    searchResults: id('search-results'),
    addMarkBtn: id('add-mark-btn'),
    marksList: id('marks-list'),
    tocList: id('toc-list'),
    tocSubtitle: id('toc-subtitle'),
    themeOptions: id('theme-options'),
    fontOptions: id('font-options'),
    turnOptions: id('turn-options'),
    landscapeLayoutRow: id('landscape-layout-row'),
    landscapeLayoutOptions: id('landscape-layout-options'),
    fontSizeRange: id('font-size-range'),
    fontSizeValue: id('font-size-value'),
    lineHeightRange: id('line-height-range'),
    lineHeightValue: id('line-height-value'),
    paraGapRange: id('para-gap-range'),
    paraGapValue: id('para-gap-value'),
    pageWidthRange: id('page-width-range'),
    pageWidthValue: id('page-width-value'),
    selectBar: id('select-bar'),
    selectCount: id('select-count'),
    selectAllBtn: id('select-all-btn'),
    selectCancelBtn: id('select-cancel-btn'),
    selectDeleteBtn: id('select-delete-btn'),
    toast: id('toast'),
  });
  el.panels = {
    toc: id('panel-toc'),
    search: id('panel-search'),
    marks: id('panel-marks'),
    settings: id('panel-settings'),
  };
}

/* -------------------------------------------------------------------------- */
/* 小工具                                                                      */
/* -------------------------------------------------------------------------- */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 10000) {
    const w = n / 10000;
    return `${w >= 10 ? Math.round(w) : w.toFixed(1).replace(/\.0$/, '')} 万`;
  }
  return Math.round(n).toLocaleString('zh-CN');
}

function formatChapterDate(timestamp) {
  try {
    return new Date(timestamp).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  } catch {
    return '';
  }
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function showToast(message, options = {}) {
  if (!message) return;
  window.clearTimeout(state.toastTimer);
  el.toast.textContent = message;
  el.toast.classList.add('show');
  state.toastTimer = window.setTimeout(() => {
    el.toast.classList.remove('show');
  }, options.duration || 2600);
}

function bookChars(book) {
  return book.charCount || countChars(book.chapters);
}

function chapterChars(chapter) {
  let total = 0;
  for (const block of chapter.blocks) {
    if (block.type !== 'img') total += (block.text || '').length;
  }
  return total;
}

function percentForPosition(book, chapterIndex, ratio) {
  const total = bookChars(book) || 1;
  let before = 0;
  let current = 0;
  book.chapters.forEach((chapter, index) => {
    if (index < chapterIndex) before += chapterChars(chapter);
    else if (index === chapterIndex) current = chapterChars(chapter);
  });
  return clamp(((before + current * clamp(ratio, 0, 1)) / total) * 100, 0, 100);
}

function paletteFor(book) {
  return COVER_PALETTES[stringHash(`${book.id}:${book.title}`) % COVER_PALETTES.length];
}

function sanitizeSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULT_SETTINGS };
  if (VALID_THEMES.includes(value.theme)) out.theme = value.theme;
  if (VALID_FONTS.includes(value.font)) out.font = value.font;
  if (Number.isFinite(Number(value.fontSize))) out.fontSize = clamp(Number(value.fontSize), 16, 30);
  if (Number.isFinite(Number(value.lineHeight))) out.lineHeight = clamp(Number(value.lineHeight), 1.5, 2.2);
  if (Number.isFinite(Number(value.paraGap))) out.paraGap = clamp(Number(value.paraGap), 0.5, 1.8);
  if (Number.isFinite(Number(value.pageWidth))) out.pageWidth = clamp(Number(value.pageWidth), 240, 860);
  if (VALID_TURN_MODES.includes(value.turnMode)) out.turnMode = value.turnMode;
  // 自动衔接与点击隐藏工具栏属于阅读器固定体验，不再提供开关，也不接受旧值关闭。
  out.autoContinue = true;
  out.tapHideChrome = true;
  if (typeof value.lastBookId === 'string') out.lastBookId = value.lastBookId;
  if (VALID_APPEARANCES.includes(value.appearance)) out.appearance = value.appearance;
  if (VALID_SHELF_LAYOUTS.includes(value.shelfLayout)) out.shelfLayout = value.shelfLayout;
  if (Number.isFinite(Number(value.brightness))) out.brightness = clamp(Number(value.brightness), 0.25, 1);
  if (VALID_LANDSCAPE_LAYOUTS.includes(value.landscapeLayout)) out.landscapeLayout = value.landscapeLayout;
  if (typeof value.healthEnabled === 'boolean') out.healthEnabled = value.healthEnabled;
  if (Number.isFinite(Number(value.healthReadMinutes))) out.healthReadMinutes = clamp(Math.round(Number(value.healthReadMinutes)), 1, 720);
  if (Number.isFinite(Number(value.healthBanMinutes))) out.healthBanMinutes = clamp(Math.round(Number(value.healthBanMinutes)), 1, 1440);
  if (typeof value.transferTarget === 'string') out.transferTarget = value.transferTarget.trim().slice(0, 80);
  return out;
}

/* -------------------------------------------------------------------------- */
/* 原生桥、外观与亮度                                                            */
/* -------------------------------------------------------------------------- */

function nativeBridge(method, ...args) {
  try {
    const bridge = window.MojuanNative;
    if (bridge && typeof bridge[method] === 'function') return bridge[method](...args);
  } catch {
    /* 浏览器环境没有原生桥 */
  }
  return undefined;
}

function appearanceIsDark() {
  const appearance = state.settings.appearance;
  if (appearance === 'dark') return true;
  if (appearance === 'light') return false;
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function setMetaThemeColor(color) {
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.removeAttribute('media');
    meta.setAttribute('content', color);
  });
}

function applyShellTheme() {
  const dark = appearanceIsDark();
  const bg = dark ? '#000000' : '#f2f2f7';
  setMetaThemeColor(bg);
  nativeBridge('setTheme', bg, Boolean(dark));
}

function syncNativeReaderTheme() {
  const theme = state.settings.theme;
  const bg = READER_BACKGROUND[theme] || READER_BACKGROUND.paper;
  const dark = theme === 'night';
  setMetaThemeColor(bg);
  nativeBridge('setTheme', bg, Boolean(dark));
}

function applyThemeForContext() {
  if (state.currentBook) syncNativeReaderTheme();
  else applyShellTheme();
}

function applyBrightness() {
  const value = clamp(Number(state.settings.brightness) || 1, 0.25, 1);
  const opacity = ((1 - value) * 0.72).toFixed(2);
  if (state.lastDimOpacity !== opacity) {
    el.dimOverlay.style.opacity = opacity;
    state.lastDimOpacity = opacity;
  }
  if (el.brightnessRange) el.brightnessRange.value = String(Math.round(value * 100));
  if (el.brightnessValue) el.brightnessValue.textContent = `${Math.round(value * 100)}%`;
}

function updateProgressTrackSize() {
  if (!el.bookProgressTrack) return;
  const width = Math.max(0, el.bookProgressTrack.clientWidth);
  state.progressTrackWidth = width;
  state.lastThumbX = NaN;
  if (width > 0) {
    const x = (state.lastPercentValue / 100) * width;
    el.progressThumb.style.transform = `translateX(${x.toFixed(1)}px)`;
    state.lastThumbX = x;
  }
}

/** 横屏阅读：原生锁定横屏，浏览器环境尝试 Screen Orientation API。 */
function applyReadingOrientation() {
  if (!state.currentBook) return;
  if (state.settings.turnMode === 'landscape') {
    nativeBridge('setOrientation', 'landscape');
    try {
      const orientation = window.screen && window.screen.orientation;
      if (orientation && typeof orientation.lock === 'function') {
        orientation.lock('landscape').catch(() => {});
      }
    } catch { /* 浏览器不支持锁定屏幕方向 */ }
  } else {
    resetReadingOrientation();
  }
}

function resetReadingOrientation() {
  nativeBridge('setOrientation', 'auto');
  try {
    const orientation = window.screen && window.screen.orientation;
    if (orientation && typeof orientation.unlock === 'function') orientation.unlock();
  } catch { /* 忽略 */ }
}

/* -------------------------------------------------------------------------- */
/* 设置                                                                        */
/* -------------------------------------------------------------------------- */

/** 横屏只是锁定屏幕方向，阅读流仍分为上下 / 左右两种；其余模式直接返回自身。 */
function effectiveTurnMode(settings = state.settings) {
  if (settings.turnMode === 'landscape') return settings.landscapeLayout === 'vertical' ? 'vertical' : 'horizontal';
  return settings.turnMode === 'vertical' ? 'vertical' : 'horizontal';
}

function isPagedTurn() {
  return effectiveTurnMode() !== 'vertical';
}

function applySettingsToDom() {
  const s = state.settings;
  el.readerView.dataset.theme = s.theme;
  el.readerView.dataset.font = s.font;
  el.readerView.dataset.turn = effectiveTurnMode(s);
  el.readerView.dataset.turnPreset = s.turnMode;
  el.libraryView.dataset.shelfLayout = s.shelfLayout;
  document.documentElement.dataset.appearance = s.appearance;
  // 主题令牌沿用 :root[data-theme] / prefers-color-scheme 的既有结构：
  // 自动模式不写 data-theme，跟随系统；纸白/夜幕写 light/dark 覆盖。
  if (s.appearance === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = s.appearance;
  const style = el.readerView.style;
  style.setProperty('--reader-font-size', `${s.fontSize}px`);
  style.setProperty('--reader-line-height', String(s.lineHeight));
  style.setProperty('--reader-para-gap', `${s.paraGap}em`);
  style.setProperty('--reader-width', `${Math.min(860, Math.max(240, s.pageWidth))}px`);

  el.fontSizeRange.value = String(Math.round(s.fontSize));
  el.fontSizeValue.textContent = `${Math.round(s.fontSize)}px`;
  el.lineHeightRange.value = String(Math.round(s.lineHeight * 10));
  el.lineHeightValue.textContent = s.lineHeight.toFixed(1);
  el.paraGapRange.value = String(Math.round(s.paraGap * 10));
  el.paraGapValue.textContent = `${s.paraGap.toFixed(1)}em`;
  syncPageWidthControl();

  el.themeOptions.querySelectorAll('[data-theme-choice]').forEach((button) => {
    const active = button.dataset.themeChoice === s.theme;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el.fontOptions.querySelectorAll('[data-font-choice]').forEach((button) => {
    const active = button.dataset.fontChoice === s.font;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el.turnOptions.querySelectorAll('[data-turn-choice]').forEach((button) => {
    const active = button.dataset.turnChoice === s.turnMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el.landscapeLayoutRow.hidden = s.turnMode !== 'landscape';
  el.landscapeLayoutOptions.querySelectorAll('[data-landscape-layout-choice]').forEach((button) => {
    const active = button.dataset.landscapeLayoutChoice === s.landscapeLayout;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el.appearanceOptions.querySelectorAll('[data-appearance-choice]').forEach((button) => {
    const active = button.dataset.appearanceChoice === s.appearance;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el.shelfLayoutOptions.querySelectorAll('[data-shelf-layout-choice]').forEach((button) => {
    const active = button.dataset.shelfLayoutChoice === s.shelfLayout;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (el.transferTarget && document.activeElement !== el.transferTarget) el.transferTarget.value = s.transferTarget || '';
  el.brightnessRange.value = String(Math.round(s.brightness * 100));
  el.brightnessValue.textContent = `${Math.round(s.brightness * 100)}%`;
  updateColumnWidth();
  updateProgressTrackSize();
  applyBrightness();
  applyThemeForContext();
  updateSettingsSummary();
}

function pageWidthMax() {
  const avail = (el.readerScroll && el.readerScroll.clientWidth) || window.innerWidth || 390;
  return clamp(Math.floor(avail / 10) * 10, 240, 860);
}

// column-width 不接受百分比；列宽取滚动容器实际宽度，列间距为 0，
// 这样每个分栏正好一屏，scrollLeft 步长与列起点严格对齐。
/* 页宽滑块上限跟随当前可用宽度（手机约 390px，桌面最高 860px），
   避免在手机上出现 390–860 这段怎么拖都没有变化的值域。 */
function syncPageWidthControl() {
  if (!el.pageWidthRange || !el.pageWidthValue) return;
  const pageMax = pageWidthMax();
  el.pageWidthRange.min = '240';
  el.pageWidthRange.max = String(pageMax);
  if (!state.settings) return;
  const pageShown = clamp(Math.round(Number(state.settings.pageWidth) || 680), 240, pageMax);
  el.pageWidthRange.value = String(pageShown);
  el.pageWidthValue.textContent = `${pageShown}px`;
}

function updateColumnWidth() {
  if (!el.readerView || !el.readerScroll) return;
  const width = Math.max(160, el.readerScroll.clientWidth);
  state.pageStep = width;
  el.readerView.style.setProperty('--page-column-width', `${width}px`);
  // 分页模式下列宽恒为整屏（一页一列），页宽改为给每一列增加左右留白，
  // 使「页宽」在左右 / 横屏模式下同样有效，且与上下模式的版心宽度一致。
  const desired = clamp(Number(state.settings.pageWidth) || 680, 240, 860);
  const sidePad = Math.max(22, Math.round((width - desired) / 2) + 22);
  el.readerView.style.setProperty('--page-side-pad', `${sidePad}px`);
  // 正文行高（--reader-line-height 为无单位倍数）；列高取整数行，
  // 使分栏断点落在行盒之间，页尾不会出现被裁掉半截的文字行。
  const line = Math.max(12, Number(state.settings.fontSize) * Number(state.settings.lineHeight));
  const available = Math.max(line, el.readerScroll.clientHeight - 2);
  const height = Math.max(line, Math.floor(available / line) * line);
  el.readerView.style.setProperty('--page-column-height', `${height}px`);
}

function scheduleSettingsSave() {
  window.clearTimeout(state.settingsTimer);
  state.settingsTimer = window.setTimeout(async () => {
    try {
      await db.setMeta('settings', { ...state.settings });
    } catch {
      /* 设置保存失败不打断阅读 */
    }
  }, 220);
}

function previewSetting(patch, label, text) {
  // 拖动滑块时只更新数值，不触碰影响整章排版的 CSS 变量；
  // 真正应用放在 change（松手）时，避免每帧重排数千段落。
  state.settings = sanitizeSettings({ ...state.settings, ...patch });
  if (label) label.textContent = text;
  scheduleSettingsSave();
}

function updateSetting(patch) {
  const previous = state.settings;
  state.settings = sanitizeSettings({ ...state.settings, ...patch });
  applySettingsToDom();
  scheduleSettingsSave();

  const turnChanged = previous.turnMode !== state.settings.turnMode;
  const landscapeLayoutChanged = previous.landscapeLayout !== state.settings.landscapeLayout;
  const flowTurnedOff = previous.autoContinue && !state.settings.autoContinue;
  // 翻页方式 / 横屏子方式 / 自动衔接开关变化会改变内容排布，需要按当前活跃章重建阅读流。
  if (state.currentBook && (turnChanged || landscapeLayoutChanged || flowTurnedOff)) {
    renderChapter(state.currentIndex, { restoreRatio: state.currentScrollRatio });
  }
  if (turnChanged) {
    applyReadingOrientation();
    showToast({ vertical: '上下滚动', horizontal: '左右翻页', landscape: '横屏阅读' }[state.settings.turnMode]);
  } else if (landscapeLayoutChanged && state.settings.turnMode === 'landscape') {
    showToast(state.settings.landscapeLayout === 'vertical' ? '横屏 · 上下滚动' : '横屏 · 左右翻页');
  }
  if (!state.settings.tapHideChrome && state.chromeHidden) setChromeHidden(false);
}

/* -------------------------------------------------------------------------- */
/* 书库渲染                                                                    */
/* -------------------------------------------------------------------------- */

function makeGeneratedCover(book) {
  const palette = paletteFor(book);
  const cover = document.createElement('div');
  cover.className = 'cover-generated';
  cover.style.setProperty('--cover-a', palette.a);
  cover.style.setProperty('--cover-b', palette.b);
  cover.style.setProperty('--cover-fg', palette.fg);

  const ornament = document.createElement('span');
  ornament.className = 'cover-ornament';

  const title = document.createElement('span');
  title.className = 'cover-title';
  title.textContent = book.title || '未命名';

  const author = document.createElement('span');
  author.className = 'cover-author';
  author.textContent = book.author || '未知作者';

  cover.append(title, author, ornament);
  return cover;
}

function makeCover(book) {
  const cover = document.createElement('div');
  cover.className = 'book-cover';

  if (book.cover) {
    const img = document.createElement('img');
    img.src = book.cover;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    cover.append(img);
  } else {
    cover.append(makeGeneratedCover(book));
  }

  const format = document.createElement('span');
  format.className = 'cover-format';
  format.textContent = book.format === 'sample' ? '示例' : String(book.format || 'BOOK').toUpperCase();

  const reading = document.createElement('div');
  reading.className = 'cover-reading';
  const pill = document.createElement('span');
  pill.className = 'reading-pill';
  const pillIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  pillIcon.setAttribute('class', 'icon');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-book');
  pillIcon.append(use);
  const pillText = document.createElement('span');
  pillText.textContent = (state.progress.get(book.id)?.percent || 0) > 0.5 ? '继续阅读' : '开始阅读';
  pill.append(pillIcon, pillText);
  reading.append(pill);

  cover.append(format, reading);
  return cover;
}

function createAddBookCard() {
  const card = document.createElement('article');
  card.className = 'book-card add-book-card';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'add-book-btn';
  button.setAttribute('aria-label', '导入新书');

  const iconWrap = document.createElement('span');
  iconWrap.className = 'add-icon';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-plus');
  svg.append(use);
  iconWrap.append(svg);

  const strong = document.createElement('strong');
  strong.textContent = '导入新书';
  const small = document.createElement('small');
  small.append(document.createTextNode('TXT / EPUB'), document.createElement('br'), document.createTextNode('也可以直接拖进窗口'));

  button.append(iconWrap, strong, small);
  card.append(button);
  return card;
}

function createBookCard(book, index) {
  const progress = state.progress.get(book.id);
  const percent = clamp(progress?.percent || 0, 0, 100);
  const totalChapters = book.chapters.length;
  const card = document.createElement('article');
  card.className = 'book-card';
  card.dataset.bookId = book.id;
  card.style.animationDelay = `${Math.min(index, 7) * 45}ms`;

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'book-open';
  open.setAttribute('aria-label', `阅读《${book.title}》`);

  const cover = makeCover(book);
  const coverProgress = document.createElement('span');
  coverProgress.className = 'cover-progress';
  const bar = document.createElement('span');
  bar.style.width = `${percent}%`;
  coverProgress.append(bar);
  cover.append(coverProgress);

  const meta = document.createElement('div');
  meta.className = 'book-meta';
  const title = document.createElement('h3');
  title.className = 'book-title';
  title.textContent = book.title || '未命名';
  const author = document.createElement('p');
  author.className = 'book-author';
  author.textContent = book.author || '未知作者';
  const foot = document.createElement('div');
  foot.className = 'book-foot';
  const left = document.createElement('span');
  left.textContent = `${book.needsReimport ? '需重新导入 · ' : ''}${totalChapters} 章 · ${formatCount(bookChars(book))}字`;
  const right = document.createElement('span');
  if (percent >= 99.5) {
    right.textContent = '已读完';
    right.className = 'finished';
  } else {
    right.textContent = percent > 0.5 ? `${Math.round(percent)}%` : '未读';
  }
  foot.append(left, right);
  meta.append(title, author, foot);
  open.append(cover, meta);

  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = 'book-menu-btn';
  menuBtn.setAttribute('aria-label', `更多操作：${book.title}`);
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.setAttribute('aria-expanded', 'false');
  const moreSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  moreSvg.setAttribute('class', 'icon');
  const moreUse = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  moreUse.setAttribute('href', '#i-more');
  moreSvg.append(moreUse);
  menuBtn.append(moreSvg);

  const menu = document.createElement('div');
  menu.className = 'book-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  menu.append(
    makeMenuAction('rename', '重命名', '#i-edit'),
    makeMenuAction('delete', '移出书架', '#i-trash', true),
  );

  card.append(open, menuBtn, menu);
  return card;
}

function makeMenuAction(action, label, iconId, danger = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = action;
  button.setAttribute('role', 'menuitem');
  if (danger) button.className = 'danger';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', iconId);
  svg.append(use);
  const span = document.createElement('span');
  span.textContent = label;
  button.append(svg, span);
  return button;
}

function sortedBooks() {
  return [...state.books].sort((a, b) => {
    const aTime = Math.max(a.updatedAt || 0, a.addedAt || 0, state.progress.get(a.id)?.updatedAt || 0);
    const bTime = Math.max(b.updatedAt || 0, b.addedAt || 0, state.progress.get(b.id)?.updatedAt || 0);
    return bTime - aTime;
  });
}

function renderLibrary() {
  const books = sortedBooks();
  el.bookGrid.replaceChildren();
  el.libraryCount.textContent = books.length ? `共 ${books.length} 本` : '';
  el.emptyState.hidden = books.length > 0;
  el.bookGrid.hidden = books.length === 0;
  if (!books.length) return;
  books.forEach((book, index) => el.bookGrid.append(createBookCard(book, index)));
  el.bookGrid.append(createAddBookCard());
  if (state.selectionMode) updateSelectionUI();
}

function updateStats() {
  const count = state.books.length;
  let chars = 0;
  let percentSum = 0;
  for (const book of state.books) {
    chars += bookChars(book);
    percentSum += clamp(state.progress.get(book.id)?.percent || 0, 0, 100);
  }
  el.statBooks.textContent = String(count);
  el.statChars.textContent = formatCount(chars);
  el.statProgress.textContent = count ? `${Math.round(percentSum / count)}%` : '0%';
}

function updateContinueButton() {
  let last = state.settings.lastBookId ? state.books.find((book) => book.id === state.settings.lastBookId) : null;
  if (!last) {
    const read = state.books
      .filter((book) => state.progress.has(book.id))
      .sort((a, b) => (state.progress.get(b.id)?.updatedAt || 0) - (state.progress.get(a.id)?.updatedAt || 0));
    last = read[0] || null;
  }
  if (last) {
    el.continueBtn.hidden = false;
    el.continueBtn.dataset.bookId = last.id;
    el.continueBtn.title = `继续阅读《${last.title}》`;
  } else {
    el.continueBtn.hidden = true;
    delete el.continueBtn.dataset.bookId;
  }
}

async function refreshLibrary() {
  renderLibrary();
  updateStats();
  updateContinueButton();
}

/* -------------------------------------------------------------------------- */
/* 书卡菜单                                                                    */
/* -------------------------------------------------------------------------- */

function closeAllMenus(except = null) {
  document.querySelectorAll('.book-card.menu-open').forEach((card) => {
    if (card === except) return;
    const menu = card.querySelector('.book-menu');
    const btn = card.querySelector('.book-menu-btn');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
    card.classList.remove('menu-open');
  });
}

function toggleMenu(card) {
  const menu = card.querySelector('.book-menu');
  const btn = card.querySelector('.book-menu-btn');
  if (!menu || !btn) return;
  const willOpen = menu.hidden;
  closeAllMenus(card);
  menu.hidden = !willOpen;
  btn.setAttribute('aria-expanded', String(willOpen));
  card.classList.toggle('menu-open', willOpen);
}

async function handleBookAction(action, card) {
  const id = card?.dataset.bookId;
  const book = state.books.find((item) => item.id === id);
  if (!book) return;
  closeAllMenus();

  if (action === 'rename') {
    const next = window.prompt('修改书名', book.title);
    if (next === null) return;
    const title = next.trim().slice(0, 80);
    if (!title || title === book.title) return;
    try {
      await db.renameBook(id, title);
      book.title = title;
      book.updatedAt = Date.now();
      await refreshLibrary();
      showToast(`书名已改为《${title}》`);
    } catch {
      showToast('书名保存失败，请重试');
    }
    return;
  }

  if (action === 'delete') {
    const ok = window.confirm(`从书架移除《${book.title}》？\n这本书的阅读进度和书签也会一起清除。`);
    if (!ok) return;
    try {
      await db.deleteBook(id);
      state.books = state.books.filter((item) => item.id !== id);
      state.progress.delete(id);
      if (state.settings.lastBookId === id) updateSetting({ lastBookId: null });
      await refreshLibrary();
      showToast(`已移出《${book.title}》`);
    } catch {
      showToast('移出失败，请重试');
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 长按多选                                                                    */
/* -------------------------------------------------------------------------- */

function updateSelectionUI() {
  const count = state.selected.size;
  el.selectCount.textContent = `已选 ${count} 本`;
  el.selectDeleteBtn.disabled = count === 0;
  el.bookGrid.querySelectorAll('.book-card[data-book-id]').forEach((card) => {
    card.classList.toggle('selected', state.selected.has(card.dataset.bookId));
  });
}

function enterSelection(bookId) {
  if (state.selectionMode) return;
  state.selectionMode = true;
  state.selected = new Set(bookId ? [bookId] : []);
  document.body.classList.add('selection-mode');
  // 兜底：部分机型会沿用缓存样式表，这里用内联样式保证多选栏压住底部标签栏。
  const tabbar = document.querySelector('.tabbar');
  if (tabbar) tabbar.style.display = 'none';
  el.selectBar.style.zIndex = '9999';
  el.selectBar.hidden = false;
  closeAllMenus();
  updateSelectionUI();
}

function exitSelection() {
  state.selectionMode = false;
  state.selected.clear();
  state.longPressFired = false;
  window.clearTimeout(state.longPressTimer);
  state.longPressTimer = 0;
  document.body.classList.remove('selection-mode');
  const tabbar = document.querySelector('.tabbar');
  if (tabbar) tabbar.style.display = '';
  el.selectBar.style.zIndex = '';
  el.selectBar.hidden = true;
  updateSelectionUI();
}

function toggleSelected(bookId) {
  if (state.selected.has(bookId)) state.selected.delete(bookId);
  else state.selected.add(bookId);
  updateSelectionUI();
}

function cancelLongPress() {
  window.clearTimeout(state.longPressTimer);
  state.longPressTimer = 0;
}

async function deleteSelected() {
  const ids = Array.from(state.selected);
  if (!ids.length) return;
  if (!window.confirm(`从书架移除选中的 ${ids.length} 本书？\n阅读进度和书签也会一起清除。`)) return;
  let ok = 0;
  for (const id of ids) {
    try { await db.deleteBook(id); ok += 1; } catch { /* 单本失败不影响其它 */ }
  }
  state.books = state.books.filter((book) => !ids.includes(book.id));
  ids.forEach((id) => state.progress.delete(id));
  if (ids.includes(state.settings.lastBookId)) updateSetting({ lastBookId: null });
  exitSelection();
  await refreshLibrary();
  showToast(`已移出 ${ok} 本书`);
}

/* -------------------------------------------------------------------------- */
/* 导入                                                                        */
/* -------------------------------------------------------------------------- */

function triggerFilePicker() {
  el.fileInput.click();
}

async function handleFiles(fileList) {
  if (state.importing) return;
  const files = Array.from(fileList || []);
  if (!files.length) return;

  state.importing = true;
  const imported = [];
  const errors = [];

  for (const file of files) {
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('文件超过 80MB，建议先拆分');
      const book = await parseBookFile(file);
      // 旧版导入的 PDF 只存了文字占位，重新导入同名原文件时直接替换，避免书架出现重复条目。
      const legacy = state.books.find((item) => item.needsReimport && item.sourceName === book.sourceName);
      if (legacy) {
        if (state.currentBook?.id === legacy.id) {
          el.legacyReimport.hidden = true;
          await closeReader();
        }
        await db.deleteBook(legacy.id);
        state.books = state.books.filter((item) => item.id !== legacy.id);
        state.progress.delete(legacy.id);
      }
      await db.putBook(book);
      state.books.push(book);
      imported.push(book);
    } catch (error) {
      errors.push(error);
    }
  }

  state.importing = false;
  el.fileInput.value = '';
  await refreshLibrary();

  // 导入结果只保留两种提示文字
  if (imported.length) {
    showToast('导入成功', { duration: 2200 });
  } else if (errors.length) {
    showToast('导入失败', { duration: 2200 });
  }
}

/* -------------------------------------------------------------------------- */
/* 阅读器：进度与章节                                                           */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* 连续衔接、工具栏显隐、翻页模式                                                */
/* -------------------------------------------------------------------------- */

function clearContinuation() {
  state.flow.chapters = [];
  state.flow.primaryIndex = -1;
  state.flowPending = false;
  state.flowPrepending = false;
  el.continuation.replaceChildren();
  if (el.priorChapters) el.priorChapters.replaceChildren();
}

function activeBlockContainer() {
  const flow = state.flow.chapters;
  if (flow.length > 1 && state.currentIndex !== state.flow.primaryIndex) {
    const prior = el.priorChapters.querySelector(`[data-chapter-index="${state.currentIndex}"] .auto-chapter-body`);
    if (prior) return prior;
    const node = el.continuation.querySelector(`[data-chapter-index="${state.currentIndex}"] .auto-chapter-body`);
    if (node) return node;
  }
  return el.chapterBody;
}

// 章节在阅读流中的纵向起点（相对滚动内容顶部）
function flowSectionTop(index) {
  const scroller = el.readerScroll;
  const scrollerTop = scroller.getBoundingClientRect().top;
  if (index === state.flow.primaryIndex) {
    const header = el.readerView.querySelector('.chapter-header');
    return (header ? header.getBoundingClientRect().top : scrollerTop) - scrollerTop + scroller.scrollTop;
  }
  const node = el.priorChapters.querySelector(`[data-chapter-index="${index}"]`)
    || el.continuation.querySelector(`[data-chapter-index="${index}"]`);
  return node ? node.getBoundingClientRect().top - scrollerTop + scroller.scrollTop : scroller.scrollHeight;
}

function findActiveChapterIndex() {
  const flow = state.flow.chapters;
  if (!flow.length) return state.currentIndex;
  const scroller = el.readerScroll;
  const line = Math.min(150, scroller.clientHeight * 0.22);
  let active = flow[0];
  for (const index of flow) {
    if (flowSectionTop(index) - scroller.scrollTop <= line) active = index;
    else break;
  }
  return active;
}

function flowLocalRatio(index) {
  const scroller = el.readerScroll;
  const flow = state.flow.chapters;
  const pos = flow.indexOf(index);
  const start = flowSectionTop(index);
  const end = pos >= 0 && pos + 1 < flow.length ? flowSectionTop(flow[pos + 1]) : scroller.scrollHeight;
  const line = Math.min(150, scroller.clientHeight * 0.22);
  return clamp((scroller.scrollTop + line - start) / Math.max(1, end - start), 0, 1);
}

function setActiveChapter(index) {
  const book = state.currentBook;
  if (!book || index === state.currentIndex) return;
  state.currentIndex = index;
  updateTocCurrent();
  const hasPrev = index > 0;
  const hasNext = index < book.chapters.length - 1;
  el.chapterIndexLabel.textContent = `第 ${index + 1} 章`;
  el.chapterTitle.textContent = book.chapters[index]?.title || `第 ${index + 1} 章`;
}

/** 向上衔接：把上一章接到当前阅读流上方，并保持当前视口位置不跳动。
 *  目录跳章后只渲染了所选章节；补上这段后，向上滚动即可返回上一章。 */
function maybePrependChapter() {
  const book = state.currentBook;
  if (!book || isPagedTurn() || state.chunkRendering || state.flowPrepending) return;
  const flow = state.flow.chapters;
  if (!flow.length) return;
  const first = flow[0];
  if (first <= 0) return;
  const scroller = el.readerScroll;
  if (scroller.scrollTop > FLOW_APPEND_THRESHOLD) return;
  if (!el.priorChapters) return;
  if (flow.length >= MAX_FLOW_CHAPTERS) {
    const tail = flow[flow.length - 1];
    if (tail > state.flow.primaryIndex && flow.length > 1) {
      const tailSection = el.continuation.querySelector(`[data-chapter-index="${tail}"]`);
      if (tailSection) tailSection.remove();
      flow.pop();
    } else if (tail === state.flow.primaryIndex && flow.length > 1) {
      // 主章节已在窗口最底部（例如从最后一章向上连续阅读）：
      // 把已滚出视口的主章节腾出，主章节槽前移一位，继续保持 8 章窗口。
      if (!dropBottomPrimary()) return;
    } else {
      return;
    }
  }
  prependPreviousChapter(first - 1);
}

/** 向上阅读达到窗口上限时，把窗口底部已离开视口的主章节丢弃，
 *  并把紧邻的上文衔接章节提升为新的主章节（与 promoteNextToPrimary 对称）。 */
function dropBottomPrimary() {
  const book = state.currentBook;
  const flow = state.flow.chapters;
  if (!book || flow.length <= 1) return false;
  const oldIndex = flow[flow.length - 1];
  const prevIndex = flow[flow.length - 2];
  if (oldIndex !== state.flow.primaryIndex || prevIndex === undefined) return false;
  const header = el.readerView.querySelector('.chapter-header');
  const viewBottom = el.readerScroll.getBoundingClientRect().bottom;
  // 主章节仍露在视口内时不能移除，避免把用户正在读的内容删掉。
  if (header && header.getBoundingClientRect().top < viewBottom) return false;
  const prevSection = el.priorChapters.querySelector(`[data-chapter-index="${prevIndex}"]`);
  const prevBody = prevSection?.querySelector('.auto-chapter-body');
  if (!prevSection || !prevBody) return false;
  const chapter = book.chapters[prevIndex];
  const nodes = Array.from(prevBody.childNodes);
  el.chapterBody.replaceChildren(...nodes);
  prevSection.remove();
  flow.pop();
  state.flow.primaryIndex = prevIndex;
  if (state.currentIndex === oldIndex) {
    state.currentIndex = prevIndex;
    el.chapterIndexLabel.textContent = `第 ${prevIndex + 1} 章`;
    el.chapterTitle.textContent = chapter?.title || `第 ${prevIndex + 1} 章`;
    updateTocCurrent();
  }
  return true;
}

function prependPreviousChapter(index) {
  const book = state.currentBook;
  const chapter = book?.chapters[index];
  if (!chapter) return;
  const token = state.renderToken;
  const scroller = el.readerScroll;
  // 用当前章标题作为锚点：无论上方插入多少内容、下方同时衔接的章节如何增长，
  // 都只根据锚点的视口位移校正 scrollTop，保证目录跳章后视口仍停在所选章节。
  const anchor = el.readerView.querySelector('.chapter-header');
  const anchorTop = anchor ? anchor.getBoundingClientRect().top : null;
  state.flow.chapters.unshift(index);
  state.flowPrepending = true;

  const section = document.createElement('section');
  section.className = 'auto-chapter prior-chapter';
  section.dataset.chapterIndex = String(index);
  const head = document.createElement('div');
  head.className = 'auto-chapter-head';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'auto-chapter-eyebrow';
  eyebrow.textContent = `第 ${index + 1} 章 · 上文`;
  const title = document.createElement('h2');
  title.className = 'auto-chapter-title';
  title.textContent = chapter.title || `第 ${index + 1} 章`;
  head.append(eyebrow, title);
  const body = document.createElement('div');
  body.className = 'chapter-body auto-chapter-body';
  section.append(head, body);
  el.priorChapters.prepend(section);

  const blocks = chapter.blocks;
  let cursor = 0;
  const step = () => {
    if (token !== state.renderToken) {
      state.flowPrepending = false;
      return;
    }
    const fragment = document.createDocumentFragment();
    const end = Math.min(cursor + FLOW_CHUNK, blocks.length);
    for (let i = cursor; i < end; i += 1) fragment.append(makeBlockNode(blocks[i], i));
    cursor = end;
    body.append(fragment);
    if (anchor && anchorTop !== null) {
      const delta = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
    }
    if (cursor < blocks.length) {
      window.requestAnimationFrame(step);
    } else {
      state.flowPrepending = false;
      window.requestAnimationFrame(() => {
        if (token !== state.renderToken) return;
        maybePrependChapter();
        updateProgressFromScroll();
      });
    }
  };
  window.requestAnimationFrame(step);
}

function maybeAppendContinuation() {
  const book = state.currentBook;
  if (!book || !state.settings.autoContinue || isPagedTurn()) return;
  if (state.flowPending || state.chunkRendering) return;
  const flow = state.flow.chapters;
  if (!flow.length) return;
  const last = flow[flow.length - 1];
  if (last >= book.chapters.length - 1) return;
  const scroller = el.readerScroll;
  const remain = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  if (remain > FLOW_APPEND_THRESHOLD) return;
  if (flow.length >= MAX_FLOW_CHAPTERS) {
    // 窗口已满：先淘汰视口上方早已读完的旧章节再继续衔接，
    // 否则读到第 8 章就会停住，只能去目录手动翻下一章。
    const freed = pruneTopChapter();
    if (!freed && flow.length >= MAX_VISIBLE_FLOW_CHAPTERS) return;
  }
  appendContinuationChapter(last + 1);
}

/** 连续阅读流滑动窗口：移除视口上方最旧的一章，并保持当前视口位置不变。
 *  顶部若是静态主章节槽（.chapter-header + #chapter-body），把紧随其后的续章
 *  提升为新的主章节，旧主章节内容丢弃；顶部若是上文衔接章节，直接移除该节。
 *  顶部章节仍有任意部分在视口内时不移除（例如极短章节连排首屏），返回 false。 */
function pruneTopChapter() {
  const book = state.currentBook;
  const flow = state.flow.chapters;
  if (!book || flow.length <= 1) return false;
  const top = flow[0];
  const scroller = el.readerScroll;
  const viewTop = scroller.getBoundingClientRect().top;
  const isPrimary = top === state.flow.primaryIndex;

  const topSection = isPrimary
    ? el.readerScroll.querySelector('.chapter-header')
    : el.priorChapters.querySelector(`[data-chapter-index="${top}"]`);
  const bottomNode = isPrimary ? el.chapterBody : topSection;
  if (!topSection || !bottomNode) return false;
  // 还有半行内容留在视口里就不淘汰，等滚过去后再回收。
  if (bottomNode.getBoundingClientRect().bottom > viewTop + 1) return false;

  if (isPrimary) return promoteNextToPrimary();
  return removePriorChapter(top);
}

function removePriorChapter(index) {
  const flow = state.flow.chapters;
  const section = el.priorChapters.querySelector(`[data-chapter-index="${index}"]`);
  if (!section) return false;
  const anchor = el.continuation.lastElementChild || el.readerScroll.querySelector('.chapter-header');
  const before = anchor ? anchor.getBoundingClientRect().top : null;
  section.remove();
  flow.shift();
  if (anchor && before !== null) {
    const delta = anchor.getBoundingClientRect().top - before;
    if (Math.abs(delta) > 0.5) el.readerScroll.scrollTop += delta;
  }
  return true;
}

/** 把 #continuation 里的下一章提升为主章节槽，复用已渲染的正文节点（不重解析）。 */
function promoteNextToPrimary() {
  const book = state.currentBook;
  const flow = state.flow.chapters;
  if (!book || flow.length <= 1) return false;
  const oldIndex = flow[0];
  const nextIndex = flow[1];
  const chapter = book.chapters[nextIndex];
  const section = el.continuation.querySelector(`[data-chapter-index="${nextIndex}"]`);
  const body = section?.querySelector('.auto-chapter-body');
  if (!chapter || !section || !body) return false;

  const anchor = el.continuation.lastElementChild;
  const usableAnchor = anchor && anchor !== section ? anchor : null;
  const before = usableAnchor ? usableAnchor.getBoundingClientRect().top : null;

  // 正文节点直接搬入主章节容器，复用图片与已解码内容，不重新解析。
  const nodes = Array.from(body.childNodes);
  el.chapterBody.replaceChildren(...nodes);
  section.remove();

  flow.shift();
  state.flow.primaryIndex = nextIndex;
  // 静态章节头在阅读流里沿用「当前活跃章」的标题；只有活跃章正好是被提升的
  // 章节时才同步改写，避免视口还在下面章节时标题短暂回跳到新主章节。
  if (state.currentIndex === oldIndex) {
    state.currentIndex = nextIndex;
    el.chapterIndexLabel.textContent = `第 ${nextIndex + 1} 章`;
    el.chapterTitle.textContent = chapter.title || `第 ${nextIndex + 1} 章`;
    updateTocCurrent();
  }
  if (usableAnchor && before !== null) {
    const delta = usableAnchor.getBoundingClientRect().top - before;
    if (Math.abs(delta) > 0.5) el.readerScroll.scrollTop += delta;
  }
  return true;
}

function appendContinuationChapter(index) {
  const book = state.currentBook;
  const chapter = book?.chapters[index];
  if (!chapter) return;
  const token = state.renderToken;
  state.flow.chapters.push(index);
  state.flowPending = true;

  const section = document.createElement('section');
  section.className = 'auto-chapter';
  section.dataset.chapterIndex = String(index);
  const head = document.createElement('div');
  head.className = 'auto-chapter-head';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'auto-chapter-eyebrow';
  eyebrow.textContent = `第 ${index + 1} 章 · 自动衔接`;
  const title = document.createElement('h2');
  title.className = 'auto-chapter-title';
  title.textContent = chapter.title || `第 ${index + 1} 章`;
  head.append(eyebrow, title);
  const body = document.createElement('div');
  body.className = 'chapter-body auto-chapter-body';
  section.append(head, body);
  el.continuation.append(section);

  const blocks = chapter.blocks;
  let cursor = 0;
  const step = () => {
    if (token !== state.renderToken) { state.flowPending = false; return; }
    const fragment = document.createDocumentFragment();
    const end = Math.min(cursor + FLOW_CHUNK, blocks.length);
    for (let i = cursor; i < end; i += 1) fragment.append(makeBlockNode(blocks[i], i));
    cursor = end;
    body.append(fragment);
    if (cursor >= blocks.length) {
      state.flowPending = false;
      // 章节很短、阅读流仍不足一屏时继续衔接，直到内容足够或达到上限
      window.requestAnimationFrame(() => {
        if (token === state.renderToken) maybeAppendContinuation();
      });
    } else {
      window.requestAnimationFrame(step);
    }
  };
  window.requestAnimationFrame(step);
}

function setChromeHidden(hidden) {
  state.chromeHidden = Boolean(hidden);
  el.readerView.classList.toggle('chrome-hidden', state.chromeHidden);
}

function toggleChrome() {
  if (!state.settings.tapHideChrome) return;
  setChromeHidden(!state.chromeHidden);
}

/* 分页模式下支持垂直滑动翻页（上滑下一页、下滑上一页），
   与点击左右区域、方向键并列作为三种翻页方式。 */
let readerGesture = null;
function onReaderPointerDown(event) {
  if (!state.currentBook || state.activePanel || !isPagedTurn()) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  readerGesture = { x: event.clientX, y: event.clientY, t: Date.now() };
}
function onReaderPointerUp(event) {
  const gesture = readerGesture;
  readerGesture = null;
  if (!gesture || !state.currentBook || !isPagedTurn()) return;
  if (Date.now() - gesture.t > 900) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (Math.abs(dy) < 42 || Math.abs(dy) < Math.abs(dx) * 1.1) return;
  state.suppressTapUntil = Date.now() + 400;   // 抑制手势后紧随的 click
  turnPage(dy < 0 ? 1 : -1);
}

function onReaderTap(event) {
  if (!state.currentBook || state.activePanel) return;
  if (state.suppressTapUntil && Date.now() < state.suppressTapUntil) return;
  if (event.target.closest('button, a, input, textarea, select, label')) return;
  const selection = window.getSelection ? window.getSelection() : null;
  if (selection && String(selection).length) return;
  if (!isPagedTurn()) {
    toggleChrome();
    return;
  }
  const rect = el.readerScroll.getBoundingClientRect();
  const x = event.clientX - rect.left;
  if (x < rect.width * 0.28) turnPage(-1);
  else if (x > rect.width * 0.72) turnPage(1);
  else toggleChrome();
}

function autoNextChapter() {
  const book = state.currentBook;
  if (!book || state.currentIndex >= book.chapters.length - 1) return;
  renderChapter(state.currentIndex + 1);
}

/** 分页模式在章节第一页继续回翻时，退到上一章的最后一页（与末页前进对称）。 */
function autoPrevChapter() {
  const book = state.currentBook;
  if (!book || state.currentIndex <= 0) return;
  renderChapter(state.currentIndex - 1, { lastPage: true });
}

function turnPage(direction) {
  const scroller = el.readerScroll;
  const size = state.pageStep || scroller.clientWidth;
  const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const current = scroller.scrollLeft;
  if (direction > 0 && current >= max - 4) {
    // 翻到末页直接衔接下一章，不再依赖浮动按钮或自动衔接开关
    autoNextChapter();
    return;
  }
  if (direction < 0 && current <= 4) { autoPrevChapter(); return; }

  // 以页为单位对齐，避免自由滑动后落在半页处
  const page = clamp(Math.round(current / size) + direction, 0, Math.ceil(max / size));
  const target = clamp(page * size, 0, max);
  scroller.scrollTo({ left: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

/** 上下模式下按屏滚动，供方向键 / 音量键复用。 */
function scrollByPage(direction) {
  const scroller = el.readerScroll;
  if (!scroller) return;
  scroller.scrollBy({
    top: direction * scroller.clientHeight * 0.86,
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
}

// 手指自由横滑后轻微吸附到最近整页；只在滚动停止后触发一次，不产生逐帧重排
function schedulePageSnap() {
  if (!isPagedTurn()) return;
  window.clearTimeout(state.pageSnapTimer);
  state.pageSnapTimer = window.setTimeout(() => {
    const scroller = el.readerScroll;
    const size = state.pageStep || scroller.clientWidth;
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const target = clamp(Math.round(scroller.scrollLeft / size) * size, 0, max);
    if (Math.abs(scroller.scrollLeft - target) > 2) {
      scroller.scrollTo({ left: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, 160);
}

function updateProgressUI(percent) {
  const book = state.currentBook;
  if (!book) return;
  const p = clamp(percent, 0, 100);
  const rounded = Math.round(p);
  // 进度条用 transform，避免滚动时每帧改 width 触发布局；
  // 所有文本只在值变化时写入，避免无意义的 DOM 写。
  const scale = (p / 100).toFixed(4);
  if (state.lastProgressScale !== scale) {
    el.bookProgressBar.style.transform = `scaleX(${scale})`;
    state.lastProgressScale = scale;
  }
  const percentText = `${rounded}%`;
  if (state.lastPercentText !== percentText) {
    el.bookProgressTrack.setAttribute('aria-valuenow', String(rounded));
    el.bookPercent.textContent = percentText;
    state.lastPercentText = percentText;
  }
  state.lastPercentValue = p;
  const thumbX = (p / 100) * state.progressTrackWidth;
  if (state.lastThumbX !== thumbX) {
    el.progressThumb.style.transform = `translateX(${thumbX.toFixed(1)}px)`;
    state.lastThumbX = thumbX;
  }
  const positionText = `${state.currentIndex + 1} / ${book.chapters.length} 章`;
  if (state.lastPositionText !== positionText) {
    el.chapterPosition.textContent = positionText;
    state.lastPositionText = positionText;
  }
  const topText = `${positionText} · ${percentText}`;
  if (state.lastTopText !== topText) {
    el.readerTopProgress.textContent = topText;
    state.lastTopText = topText;
  }
}

function currentScrollState() {
  const scroller = el.readerScroll;
  const horizontal = isPagedTurn();
  const max = horizontal
    ? Math.max(0, scroller.scrollWidth - scroller.clientWidth)
    : Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const position = horizontal ? scroller.scrollLeft : scroller.scrollTop;
  const ratio = max > 0 ? clamp(position / max, 0, 1) : 0;
  const book = state.currentBook;
  if (!book) return { ratio: 0, percent: 0, max };
  const isLast = state.currentIndex === book.chapters.length - 1;
  const effective = isLast && max <= 0 ? 1 : ratio;
  return { ratio, percent: percentForPosition(book, state.currentIndex, effective), max };
}

function updateProgressFromScroll() {
  // 连续阅读流里同时存在多章：以视口参考线所在章节作为当前章，
  // 用该章在阅读流内的局部比例计算全书进度，保证目录、书签与进度一致。
  if (state.flow.chapters.length > 1 && !isPagedTurn()) {
    const active = findActiveChapterIndex();
    if (active !== state.currentIndex) setActiveChapter(active);
    const ratio = flowLocalRatio(active);
    const percent = percentForPosition(state.currentBook, active, ratio);
    state.currentScrollRatio = ratio;
    updateProgressUI(percent);
    return { ratio, percent, max: Math.max(0, el.readerScroll.scrollHeight - el.readerScroll.clientHeight) };
  }
  const current = currentScrollState();
  state.currentScrollRatio = current.ratio;
  updateProgressUI(current.percent);
  return current;
}

function onReaderScroll() {
  // 滚动事件合并到每帧一次，避免高频 layout thrash
  if (!state.currentBook || state.chunkRendering || state.scrollRaf) return;
  state.scrollRaf = window.requestAnimationFrame(() => {
    state.scrollRaf = 0;
    if (!state.currentBook) return;
    updateProgressFromScroll();
    scheduleProgressSave();
    maybeAppendContinuation();
    maybePrependChapter();
    schedulePageSnap();
  });
}

function scheduleProgressSave() {
  window.clearTimeout(state.progressTimer);
  state.progressTimer = window.setTimeout(() => {
    persistProgress().catch(() => {});
  }, 320);
}

async function persistProgress() {
  const book = state.currentBook;
  if (!book) return;
  const chapter = book.chapters[state.currentIndex];
  if (!chapter) return;
  const current = updateProgressFromScroll();
  const record = {
    bookId: book.id,
    chapterId: chapter.id,
    chapterIndex: state.currentIndex,
    scrollRatio: current.ratio,
    percent: current.percent,
    updatedAt: Date.now(),
  };
  state.progress.set(book.id, record);
  try {
    await db.putProgress(record);
  } catch {
    showToast('阅读进度暂时没有写入本地书库');
  }
}

function makeBlockNode(block, blockIndex) {
  let node;
  if (block.type === 'img') {
    node = document.createElement('figure');
    node.className = 'image-block';
    const img = document.createElement('img');
    img.alt = block.alt || '插图';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.src = block.src;
    node.append(img);
    if (block.alt) {
      const caption = document.createElement('figcaption');
      caption.textContent = block.alt;
      node.append(caption);
    }
  } else if (block.type === 'h') {
    node = document.createElement('h2');
    node.className = 'section-heading';
    node.textContent = block.text || '';
  } else if (block.type === 'quote') {
    node = document.createElement('blockquote');
    node.textContent = block.text || '';
  } else {
    node = document.createElement('p');
    node.textContent = block.text || '';
  }
  node.dataset.blockIndex = String(blockIndex);
  return node;
}

function applyScrollRatio(ratio) {
  const scroller = el.readerScroll;
  if (isPagedTurn()) {
    const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    scroller.scrollLeft = max * clamp(ratio, 0, 1);
    return;
  }
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  scroller.scrollTop = max * clamp(ratio, 0, 1);
}

function scrollToBlock(blockIndex, token) {
  const target = activeBlockContainer().querySelector(`[data-block-index="${blockIndex}"]`);
  if (!target) return;
  const scroller = el.readerScroll;
  if (isPagedTurn()) {
    // 多列分页下目标可能位于任意一列，按列宽横向定位
    const scrollerRect = scroller.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const column = Math.round((rect.left - scrollerRect.left + scroller.scrollLeft) / Math.max(1, scroller.clientWidth));
    scroller.scrollTo({ left: column * scroller.clientWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    target.classList.remove('block-highlight');
    void target.offsetWidth;
    target.classList.add('block-highlight');
    window.setTimeout(() => target.classList.remove('block-highlight'), 1850);
    window.setTimeout(() => {
      if (token === state.renderToken) { updateProgressFromScroll(); scheduleProgressSave(); }
    }, 520);
    return;
  }
  const scrollerTop = scroller.getBoundingClientRect().top;
  const targetTop = target.getBoundingClientRect().top - scrollerTop + scroller.scrollTop - Math.min(150, scroller.clientHeight * 0.2);
  const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
  scroller.scrollTo({ top: Math.max(0, targetTop), behavior });

  target.classList.remove('block-highlight');
  // 重启动画
  void target.offsetWidth;
  target.classList.add('block-highlight');
  window.setTimeout(() => target.classList.remove('block-highlight'), 1850);

  window.setTimeout(() => {
    if (token !== state.renderToken) return;
    // 目标进入视口后实际尺寸才最终确定（屏外段落可能用估算尺寸占位），
    // 此处按需做一次位置校正，保证搜索 / 书签跳转落点准确。
    const rect = target.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const offset = Math.min(150, scroller.clientHeight * 0.2);
    const delta = rect.top - scrollerRect.top - offset;
    if (Math.abs(delta) > 24) scroller.scrollTop += delta;
    updateProgressFromScroll();
    scheduleProgressSave();
  }, behavior === 'smooth' ? 520 : 80);
}

function renderChapter(index, options = {}) {
  const book = state.currentBook;
  if (!book) return;
  const total = book.chapters.length;
  const nextIndex = clamp(Number(index) || 0, 0, total - 1);
  const chapter = book.chapters[nextIndex];
  if (!chapter) return;

  const token = ++state.renderToken;
  state.currentIndex = nextIndex;
  state.currentScrollRatio = 0;
  clearContinuation();
  state.flow.chapters = [nextIndex];
  state.flow.primaryIndex = nextIndex;

  el.readerScroll.scrollTop = 0;
  el.readerScroll.scrollLeft = 0;
  el.chapterIndexLabel.textContent = `第 ${nextIndex + 1} 章`;
  el.chapterCountLabel.textContent = `共 ${total} 章`;
  el.chapterTitle.textContent = chapter.title || `第 ${nextIndex + 1} 章`;

  const hasPrev = nextIndex > 0;
  const hasNext = nextIndex < total - 1;

  updateProgressUI(percentForPosition(book, nextIndex, 0));
  updateTocCurrent();
  window.requestAnimationFrame(() => { if (token === state.renderToken) updateProgressTrackSize(); });

  const restoreRatio = Number.isFinite(options.restoreRatio) ? clamp(options.restoreRatio, 0, 1) : 0;
  const highlightBlock = Number.isInteger(options.highlightBlock) ? options.highlightBlock : null;

  // 长章节按帧分批挂载：单帧节点数有上限，避免一次性插入数千段落造成长任务
  const blocks = chapter.blocks;
  let cursor = 0;
  state.chunkRendering = true;
  el.chapterBody.replaceChildren();

  const appendChunk = () => {
    const fragment = document.createDocumentFragment();
    const end = Math.min(cursor + FLOW_CHUNK, blocks.length);
    for (let i = cursor; i < end; i += 1) fragment.append(makeBlockNode(blocks[i], i));
    cursor = end;
    el.chapterBody.append(fragment);
    return cursor >= blocks.length;
  };

  const finishRender = () => {
    state.chunkRendering = false;
    if (token !== state.renderToken) return;
    if (highlightBlock !== null) {
      scrollToBlock(highlightBlock, token);
      return;
    }
    applyScrollRatio(restoreRatio);
    // 回退到上一章时定位到该章最后一页，避免总落在章节开头
    if (options.lastPage && isPagedTurn()) {
      const scroller = el.readerScroll;
      scroller.scrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    }
    updateProgressFromScroll();
    scheduleProgressSave();
    // 首屏图片撑开布局后按需校正一次位置，不阻塞首屏显示
    if (restoreRatio > 0) {
      const pending = Array.from(el.chapterBody.querySelectorAll('img'))
        .slice(0, 8).filter((img) => !img.complete);
      if (pending.length) {
        let timer = 0;
        const correct = () => {
          if (token !== state.renderToken) return;
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            if (token === state.renderToken) applyScrollRatio(restoreRatio);
          }, 120);
        };
        pending.forEach((img) => {
          img.addEventListener('load', correct, { once: true });
          img.addEventListener('error', correct, { once: true });
        });
      }
    }
    // 首屏布局稳定后再判断是否需要衔接下一章
    window.requestAnimationFrame(() => {
      if (token === state.renderToken) {
        maybeAppendContinuation();
        maybePrependChapter();
      }
    });
  };

  const step = () => {
    if (token !== state.renderToken) { state.chunkRendering = false; return; }
    if (appendChunk()) window.requestAnimationFrame(finishRender);
    else window.requestAnimationFrame(step);
  };
  window.requestAnimationFrame(step);
}

function navigateChapter(direction) {
  const book = state.currentBook;
  if (!book) return;
  const target = state.currentIndex + direction;
  if (target < 0 || target >= book.chapters.length) return;
  renderChapter(target);
}

async function openBook(id) {
  const book = state.books.find((item) => item.id === id);
  if (!book) {
    showToast('书库里找不到这本书');
    return;
  }
  closeAllMenus();
  closePanels({ restoreFocus: false });

  state.libraryFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.currentBook = book;
  state.marks = await db.getMarks(id).catch(() => []);
  state.search = { query: '', hits: [], occurrenceCount: 0, blockCount: 0, truncated: false };
  el.searchInput.value = '';
  el.searchResults.replaceChildren();
  el.searchSummary.textContent = '';

  const progress = state.progress.get(id);
  let chapterIndex = 0;
  let restoreRatio = 0;
  if (progress) {
    const found = book.chapters.findIndex((chapter) => chapter.id === progress.chapterId);
    if (found >= 0) {
      chapterIndex = found;
      restoreRatio = clamp(progress.scrollRatio || 0, 0, 1);
    } else {
      chapterIndex = clamp(progress.chapterIndex || 0, 0, book.chapters.length - 1);
    }
  }

  state.settings.lastBookId = id;
  scheduleSettingsSave();

  el.readerBookTitle.textContent = book.title;
  el.readerView.hidden = false;
  el.libraryView.setAttribute('aria-hidden', 'true');
  document.body.classList.add('reader-open');
  setChromeHidden(false);
  applySettingsToDom();
  renderToc();
  renderMarks();
  renderChapter(chapterIndex, { restoreRatio });
  el.legacyReimport.hidden = !book.needsReimport;
  syncNativeReaderState(true);
  nativeBridge('setImmersive', true);
  applyReadingOrientation();
  syncNativeReaderTheme();
  window.requestAnimationFrame(() => { updateProgressTrackSize(); if (state.currentBook) updateProgressFromScroll(); });
  // 不给阅读容器设置焦点：Android WebView 会给可聚焦容器绘制橙色焦点环。
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
}

async function closeReader() {
  if (!state.currentBook) return;
  const closedBookId = state.currentBook.id;
  window.clearTimeout(state.progressTimer);
  await persistProgress().catch(() => {});
  closePanels({ restoreFocus: false });
  el.readerView.hidden = true;
  el.legacyReimport.hidden = true;
  syncNativeReaderState(false);
  nativeBridge('setImmersive', false);
  resetReadingOrientation();
  applyShellTheme();
  el.libraryView.removeAttribute('aria-hidden');
  document.body.classList.remove('reader-open');
  state.currentBook = null;
  state.marks = [];
  state.editingNoteId = null;
  clearContinuation();
  state.renderToken += 1;
  await refreshLibrary();
  const card = Array.from(el.bookGrid.querySelectorAll('.book-card')).find((item) => item.dataset.bookId === closedBookId);
  const target = card?.querySelector('.book-open') || el.importBtnTop;
  if (target) target.focus({ preventScroll: true });
}

/* -------------------------------------------------------------------------- */
/* 目录、面板、搜索、书签                                                        */
/* -------------------------------------------------------------------------- */

function updateTocCurrent() {
  if (!el.tocList) return;
  el.tocList.querySelectorAll('.toc-item').forEach((item) => {
    item.classList.toggle('current', Number(item.dataset.index) === state.currentIndex);
  });
}

function renderToc() {
  const book = state.currentBook;
  if (!book) return;
  const fragment = document.createDocumentFragment();
  book.chapters.forEach((chapter, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toc-item';
    if (index === state.currentIndex) button.classList.add('current');
    button.dataset.index = String(index);

    const num = document.createElement('span');
    num.className = 'toc-num';
    num.textContent = String(index + 1).padStart(2, '0');
    const title = document.createElement('span');
    title.className = 'toc-title';
    title.textContent = chapter.title || `第 ${index + 1} 章`;
    button.append(num, title);
    fragment.append(button);
  });
  el.tocList.replaceChildren(fragment);
  el.tocSubtitle.textContent = `${book.title} · 共 ${book.chapters.length} 章`;
}

function panelIsOpen(name) {
  return Boolean(el.panels[name]?.classList.contains('open'));
}

function openPanel(name) {
  if (!state.currentBook || !el.panels[name]) return;
  if (state.activePanel === name) {
    closePanels();
    return;
  }
  closeAllMenus();
  setChromeHidden(false);
  state.lastPanelTrigger = document.activeElement && document.activeElement.closest
    ? document.activeElement.closest('[data-panel]')
    : null;

  Object.entries(el.panels).forEach(([panelName, panel]) => {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('inert', '');
    if (panelName === name) {
      panel.classList.add('open');
      panel.setAttribute('aria-hidden', 'false');
      panel.removeAttribute('inert');
    }
  });
  state.activePanel = name;
  el.sheetBackdrop.hidden = false;

  if (name === 'toc') {
    renderToc();
    window.requestAnimationFrame(() => {
      const current = el.tocList.querySelector('.toc-item.current');
      if (current) current.scrollIntoView({ block: 'center' });
    });
  } else if (name === 'marks') {
    renderMarks();
  } else if (name === 'search') {
    if (state.search.query === el.searchInput.value.trim()) renderSearch();
    else renderSearch();
    window.setTimeout(() => {
      el.searchInput.focus({ preventScroll: true });
      el.searchInput.select();
    }, 60);
  } else if (name === 'settings') {
    applySettingsToDom();
  }
}

function closePanels(options = {}) {
  const restoreFocus = options.restoreFocus !== false;
  const trigger = state.lastPanelTrigger;
  state.activePanel = null;
  el.sheetBackdrop.hidden = true;
  Object.values(el.panels).forEach((panel) => {
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('inert', '');
  });
  if (restoreFocus && trigger && trigger.isConnected) trigger.focus({ preventScroll: true });
}

function focusReader() {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
}

function jumpToChapter(index) {
  closePanels({ restoreFocus: false });
  renderChapter(index);
  focusReader();
}

function appendHighlighted(container, text, query) {
  const q = String(query || '').toLocaleLowerCase('zh-CN');
  if (!q) {
    container.append(document.createTextNode(text));
    return;
  }
  const lower = text.toLocaleLowerCase('zh-CN');
  let from = 0;
  while (from <= lower.length) {
    const at = lower.indexOf(q, from);
    if (at < 0) break;
    if (at > from) container.append(document.createTextNode(text.slice(from, at)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(at, at + query.length);
    container.append(mark);
    from = at + q.length;
  }
  if (from < text.length) container.append(document.createTextNode(text.slice(from)));
}

function runSearch(queryText) {
  const book = state.currentBook;
  if (!book) return;
  const query = String(queryText || '').trim();
  const snapshot = { query, hits: [], occurrenceCount: 0, blockCount: 0, truncated: false };
  if (!query) {
    state.search = snapshot;
    renderSearch();
    return;
  }
  const needle = query.toLocaleLowerCase('zh-CN');

  for (let chapterIndex = 0; chapterIndex < book.chapters.length; chapterIndex += 1) {
    const chapter = book.chapters[chapterIndex];
    for (let blockIndex = 0; blockIndex < chapter.blocks.length; blockIndex += 1) {
      const block = chapter.blocks[blockIndex];
      if (block.type === 'img' || !block.text) continue;
      const haystack = block.text.toLocaleLowerCase('zh-CN');
      let first = -1;
      let count = 0;
      let from = 0;
      while (from <= haystack.length) {
        const at = haystack.indexOf(needle, from);
        if (at < 0) break;
        if (first < 0) first = at;
        count += 1;
        from = at + Math.max(1, needle.length);
      }
      if (!count) continue;
      snapshot.occurrenceCount += count;
      snapshot.blockCount += 1;
      if (snapshot.hits.length < MAX_SEARCH_HITS) {
        const start = Math.max(0, first - 26);
        const end = Math.min(block.text.length, first + query.length + 48);
        const snippet = `${start > 0 ? '…' : ''}${block.text.slice(start, end)}${end < block.text.length ? '…' : ''}`;
        snapshot.hits.push({
          chapterIndex,
          chapterTitle: chapter.title,
          blockIndex,
          snippet,
        });
      } else {
        snapshot.truncated = true;
      }
    }
  }
  state.search = snapshot;
  renderSearch();
}

function renderSearch() {
  const snapshot = state.search;
  el.searchResults.replaceChildren();
  if (!state.currentBook) return;
  if (!snapshot.query) {
    el.searchSummary.textContent = '输入一个词，按 Enter 或停一下就会开始查找。';
    return;
  }
  if (!snapshot.hits.length) {
    el.searchSummary.textContent = `没有找到“${snapshot.query}”`;
    const empty = document.createElement('div');
    empty.className = 'search-empty';
    empty.textContent = '换一个更短的词试试，比如人物名字或地名。';
    el.searchResults.append(empty);
    return;
  }
  el.searchSummary.textContent = `找到 ${snapshot.occurrenceCount} 处，分布在 ${snapshot.blockCount} 个段落${snapshot.truncated ? ` · 仅显示前 ${snapshot.hits.length} 条` : ''}`;
  const fragment = document.createDocumentFragment();
  for (const hit of snapshot.hits) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'search-result';
    button.dataset.chapterIndex = String(hit.chapterIndex);
    button.dataset.blockIndex = String(hit.blockIndex);
    const chapter = document.createElement('span');
    chapter.className = 'result-chapter';
    chapter.textContent = `第 ${hit.chapterIndex + 1} 章 · ${hit.chapterTitle}`;
    const snippet = document.createElement('span');
    snippet.className = 'result-snippet';
    appendHighlighted(snippet, hit.snippet, snapshot.query);
    button.append(chapter, snippet);
    fragment.append(button);
  }
  el.searchResults.replaceChildren(fragment);
}

function scheduleSearch() {
  window.clearTimeout(state.searchTimer);
  if (!el.searchInput.value.trim()) {
    runSearch('');
    return;
  }
  state.searchTimer = window.setTimeout(() => runSearch(el.searchInput.value), 180);
}

function renderMarks() {
  const book = state.currentBook;
  if (!book) return;
  const marks = [...state.marks].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  el.marksList.replaceChildren();
  if (!marks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-note';
    empty.textContent = '还没有书签。读到想记住的段落时，点上面的按钮。';
    el.marksList.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const mark of marks) {
    const item = document.createElement('div');
    item.className = 'mark-item';
    item.dataset.markId = mark.id;

    const text = document.createElement('p');
    text.className = 'mark-text';
    text.textContent = mark.snippet || '（这一段没有文字）';

    const meta = document.createElement('div');
    meta.className = 'mark-meta';
    const left = document.createElement('span');
    left.className = 'mark-meta-left';
    const chapter = book.chapters.find((itemChapter) => itemChapter.id === mark.chapterId) || book.chapters[mark.chapterIndex];
    left.textContent = `第 ${(mark.chapterIndex || 0) + 1} 章${mark.createdAt ? ` · ${formatChapterDate(mark.createdAt)}` : ''}`;
    left.title = chapter?.title || '';

    const actions = document.createElement('div');
    actions.className = 'mark-actions';
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'mark-link';
    jump.dataset.action = 'jump';
    jump.textContent = '翻到这里';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mark-delete';
    del.dataset.action = 'delete';
    del.setAttribute('aria-label', '删除书签');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-trash');
    svg.append(use);
    del.append(svg);
    actions.append(jump, del);
    meta.append(left, actions);

    // 笔记区：显示在摘录下方，用户可自主填写并保存在本机
    const noteWrap = document.createElement('div');
    noteWrap.className = 'mark-note';
    if (state.editingNoteId === mark.id) {
      const editor = document.createElement('textarea');
      editor.className = 'mark-note-editor';
      editor.dataset.noteInput = '';
      editor.rows = 3;
      editor.placeholder = '写下这一刻的想法…';
      editor.setAttribute('aria-label', '书签笔记');
      editor.value = mark.note || '';
      const editorActions = document.createElement('div');
      editorActions.className = 'mark-note-actions';
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'mark-note-save';
      save.dataset.action = 'save-note';
      save.textContent = '保存笔记';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'mark-note-cancel';
      cancel.dataset.action = 'cancel-note';
      cancel.textContent = '取消';
      editorActions.append(save, cancel);
      noteWrap.append(editor, editorActions);
    } else {
      if (mark.note) {
        const noteText = document.createElement('p');
        noteText.className = 'mark-note-text';
        noteText.textContent = mark.note;
        noteWrap.append(noteText);
      }
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'mark-note-edit';
      edit.dataset.action = 'edit-note';
      edit.textContent = mark.note ? '编辑笔记' : '写笔记';
      noteWrap.append(edit);
    }

    item.append(text, noteWrap, meta);
    fragment.append(item);
  }
  el.marksList.replaceChildren(fragment);
}

function getCurrentBlockIndex() {
  const scroller = el.readerScroll;
  const bodyRect = scroller.getBoundingClientRect();
  const targetY = bodyRect.top + Math.min(150, scroller.clientHeight * 0.22);
  const items = Array.from(activeBlockContainer().children);
  if (!items.length) return 0;
  const found = items.find((node) => node.getBoundingClientRect().bottom > targetY);
  return Number((found || items[items.length - 1]).dataset.blockIndex || 0);
}

async function addBookmark() {
  const book = state.currentBook;
  if (!book) return;
  updateProgressFromScroll(); // 连续阅读流中先同步到视口所在的活跃章
  const chapter = book.chapters[state.currentIndex];
  if (!chapter) return;
  const blockIndex = getCurrentBlockIndex();
  const duplicate = state.marks.find((mark) => mark.chapterId === chapter.id && mark.blockIndex === blockIndex);
  if (duplicate) {
    showToast('这个位置已经有一枚书签了');
    return;
  }
  const block = chapter.blocks[blockIndex];
  const snippet = block
    ? (block.type === 'img' ? `［插图］${block.alt || ''}` : String(block.text || '').slice(0, 90))
    : chapter.title;
  const mark = {
    id: uid('mark'),
    bookId: book.id,
    chapterId: chapter.id,
    chapterIndex: state.currentIndex,
    blockIndex,
    snippet,
    createdAt: Date.now(),
  };
  try {
    await db.putMark(mark);
    state.marks.push(mark);
    renderMarks();
    showToast('书签已放好');
  } catch {
    showToast('书签保存失败，请重试');
  }
}

async function handleMarkAction(action, markId) {
  const book = state.currentBook;
  if (!book) return;
  const mark = state.marks.find((item) => item.id === markId);
  if (!mark) return;
  if (action === 'jump') {
    closePanels({ restoreFocus: false });
    const found = book.chapters.findIndex((chapter) => chapter.id === mark.chapterId);
    const chapterIndex = found >= 0 ? found : clamp(mark.chapterIndex || 0, 0, book.chapters.length - 1);
    renderChapter(chapterIndex, { highlightBlock: mark.blockIndex });
    focusReader();
    return;
  }
  if (action === 'edit-note') {
    state.editingNoteId = mark.id;
    renderMarks();
    const editor = el.marksList.querySelector('[data-note-input]');
    if (editor) editor.focus({ preventScroll: true });
    return;
  }
  if (action === 'cancel-note') {
    state.editingNoteId = null;
    renderMarks();
    return;
  }
  if (action === 'save-note') {
    const editor = el.marksList.querySelector('[data-note-input]');
    const note = editor ? editor.value.trim() : '';
    mark.note = note;
    mark.noteUpdatedAt = Date.now();
    try {
      await db.putMark(mark);
      state.editingNoteId = null;
      renderMarks();
      showToast(note ? '笔记已保存' : '笔记已清空');
    } catch {
      showToast('笔记保存失败，请重试');
    }
    return;
  }
  if (action === 'delete') {
    if (state.editingNoteId === markId) state.editingNoteId = null;
    try {
      await db.deleteMark(markId);
      state.marks = state.marks.filter((item) => item.id !== markId);
      renderMarks();
      showToast('书签已删除');
    } catch {
      showToast('删除书签失败，请重试');
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 进度条拖动、传书与自定义快捷方式                                               */
/* -------------------------------------------------------------------------- */

function percentAtPointer(event) {
  const rect = el.bookProgressTrack.getBoundingClientRect();
  return clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1) * 100;
}

function seekToPercent(percent) {
  const book = state.currentBook;
  if (!book) return;
  const total = bookChars(book);
  if (total <= 1) return;
  const target = (clamp(percent, 0, 100) / 100) * total;
  let before = 0;
  let chapterIndex = book.chapters.length - 1;
  let ratio = 1;
  for (let i = 0; i < book.chapters.length; i += 1) {
    const chars = chapterChars(book.chapters[i]);
    if (target <= before + chars || i === book.chapters.length - 1) {
      chapterIndex = i;
      ratio = chars > 0 ? clamp((target - before) / chars, 0, 1) : 0;
      break;
    }
    before += chars;
  }
  renderChapter(chapterIndex, { restoreRatio: ratio });
  scheduleProgressSave();
}

function bindProgressSeek() {
  el.bookProgressTrack.addEventListener('pointerdown', (event) => {
    if (!state.currentBook) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    state.seekDrag = { pointerId: event.pointerId };
    el.readerView.classList.add('seeking');
    try { el.bookProgressTrack.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
    state.seekPercent = percentAtPointer(event);
    updateProgressUI(state.seekPercent);
  });
  el.bookProgressTrack.addEventListener('pointermove', (event) => {
    if (!state.seekDrag) return;
    state.seekPercent = percentAtPointer(event);
    updateProgressUI(state.seekPercent);
  });
  const finish = (event) => {
    if (!state.seekDrag) return;
    let percent = state.seekPercent;
    if (event && typeof event.clientX === 'number' && event.type === 'pointerup') percent = percentAtPointer(event);
    state.seekDrag = null;
    el.readerView.classList.remove('seeking');
    seekToPercent(percent);
  };
  el.bookProgressTrack.addEventListener('pointerup', finish);
  el.bookProgressTrack.addEventListener('pointercancel', finish);
}

function defaultTransferHint() {
  return window.MojuanNative && typeof window.MojuanNative.startTransfer === 'function'
    ? '同一 Wi-Fi 下用「开启接收」；没有网络时用「无网直连」开本机热点，让对方连上热点后扫码或打开地址上传。'
    : '当前为浏览器版：请让接收设备开启传书页，用本机浏览器扫码或打开地址上传；应用内直传需安卓 App。';
}

function loadQrScript() {
  return new Promise((resolve, reject) => {
    if (window.QRCode) { resolve(); return; }
    const script = document.createElement('script');
    script.src = 'src/vendor/qrcodejs/qrcode.min.js';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('二维码库加载失败'));
    document.head.append(script);
  });
}

function renderQrCode(container, text) {
  if (!container) return;
  container.replaceChildren();
  if (!text) return;
  loadQrScript().then(() => {
    try {
      new window.QRCode(container, {
        text,
        width: 160,
        height: 160,
        correctLevel: window.QRCode.CorrectLevel ? window.QRCode.CorrectLevel.M : 1,
      });
    } catch { /* 二维码生成失败不阻塞地址展示 */ }
  }).catch(() => {});
}

function wifiQrText(ssid, password) {
  const esc = (value) => String(value || '').replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:WPA;S:${esc(ssid)};P:${esc(password)};;`;
}

function updateTransferPanel(info) {
  const urls = info.urls || [];
  const offline = Boolean(info.ssid);
  el.transferHotspot.hidden = !offline;
  if (offline) {
    el.transferSsid.textContent = info.ssid;
    el.transferPass.textContent = info.password || '（无密码）';
    renderQrCode(el.transferHotspotQr, wifiQrText(info.ssid, info.password));
  } else {
    el.transferSsid.textContent = '';
    el.transferPass.textContent = '';
    el.transferHotspotQr.replaceChildren();
  }
  el.transferUrls.replaceChildren();
  urls.forEach((url) => {
    const line = document.createElement('div');
    line.className = 'transfer-url';
    line.textContent = url;
    el.transferUrls.append(line);
  });
  renderQrCode(el.transferQr, urls[0] || '');
}

function setTransferButtonsVisible(visible) {
  [el.transferStart, el.transferOffline].forEach((button) => {
    if (!button) return;
    button.hidden = !visible;
    if (button.parentElement) button.parentElement.hidden = !visible;
  });
}

function startTransfer() {
  const raw = nativeBridge('startTransfer');
  if (raw === undefined) {
    el.transferHint.textContent = defaultTransferHint();
    return;
  }
  let info = null;
  try { info = JSON.parse(String(raw)); } catch { info = null; }
  if (!info || !info.ok) {
    const message = (info && info.error) || '传书服务启动失败';
    el.transferHint.textContent = message;
    showToast(message);
    return;
  }
  state.transfer = { active: true, offline: false, urls: info.urls || [], received: 0 };
  setTransferButtonsVisible(false);
  el.transferPanel.hidden = false;
  el.transferStatus.textContent = '等待对方上传…';
  el.transferHint.textContent = '让另一台设备扫描二维码或在浏览器打开上面的地址上传；保持此页面打开，对方传完会自动加入本机书架。';
  updateTransferPanel(info);
  updateSettingsSummary();
}

function startOfflineTransfer() {
  const raw = nativeBridge('startOfflineTransfer');
  if (raw === undefined) {
    el.transferHint.textContent = '浏览器版不支持无网直连；请让接收设备开启传书页，用本机浏览器扫码或打开地址上传。';
    return;
  }
  let res = null;
  try { res = JSON.parse(String(raw)); } catch { res = null; }
  if (res && res.pending) {
    el.transferHint.textContent = '正在请求“附近设备”权限并开启本机热点…';
    return;
  }
  const message = (res && res.error) || '开启无网直连失败';
  el.transferHint.textContent = message;
  showToast(message);
}

window.__mojuanOfflineResult = (raw) => {
  let info = null;
  try { info = JSON.parse(String(raw)); } catch { info = null; }
  if (!info || !info.ok) {
    const message = (info && info.error) || '开启无网直连失败';
    el.transferHint.textContent = message;
    showToast(message);
    updateSettingsSummary();
    return;
  }
  state.transfer = { active: true, offline: true, urls: info.urls || [], received: 0, ssid: info.ssid || '' };
  setTransferButtonsVisible(false);
  el.transferPanel.hidden = false;
  el.transferStatus.textContent = '等待对方上传…';
  el.transferHint.textContent = '让对方设备连接上面的热点（扫码或手动输入密码），再打开地址上传；离开此页面或退到后台会自动关闭热点。';
  updateTransferPanel(info);
  updateSettingsSummary();
};

function resetTransferPanel() {
  state.transfer.active = false;
  state.transfer.offline = false;
  state.transfer.urls = [];
  closeTransferLibraryPicker();
  if (!el.transferPanel) return;
  el.transferPanel.hidden = true;
  setTransferButtonsVisible(true);
  if (el.transferHotspot) el.transferHotspot.hidden = true;
  if (el.transferSsid) el.transferSsid.textContent = '';
  if (el.transferPass) el.transferPass.textContent = '';
  if (el.transferHotspotQr) el.transferHotspotQr.replaceChildren();
  el.transferQr.replaceChildren();
  el.transferUrls.replaceChildren();
  el.transferStatus.textContent = '等待对方上传…';
  el.transferHint.textContent = defaultTransferHint();
}

function stopTransfer() {
  nativeBridge('stopTransfer');
  resetTransferPanel();
  updateSettingsSummary();
}

window.__mojuanTransferStopped = () => {
  if (!state.transfer.active) return;
  resetTransferPanel();
  el.transferHint.textContent = '应用退到后台，传书已停止；如需继续请重新开启。';
  updateSettingsSummary();
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 把书库中已解析的书重新打包为接收端可直接解析的 HTML（含内嵌 data URL 图片），
 *  不依赖原文件是否还留在手机存储里。 */
function buildBookHtml(book) {
  const parts = ['<!doctype html><html><head><meta charset="utf-8"><title>',
    escapeHtml(book.title || '未命名'), '</title></head><body>'];
  for (const chapter of book.chapters || []) {
    const blocks = chapter.blocks || [];
    if (!blocks.length) continue;
    parts.push('<section><h1>', escapeHtml(chapter.title || '未命名章节'), '</h1>');
    for (const block of blocks) {
      if (block.type === 'img') {
        const src = String(block.src || '');
        if (/^data:image\//i.test(src)) {
          parts.push('<figure><img src="', escapeHtml(src), '" alt="', escapeHtml(block.alt || ''), '"></figure>');
        } else if (block.alt) {
          parts.push('<p>［插图：', escapeHtml(block.alt), '］</p>');
        }
      } else if (block.type === 'quote') {
        parts.push('<blockquote>', escapeHtml(block.text || ''), '</blockquote>');
      } else {
        // 内容里的小标题按段落保留，避免接收端再次按标题拆章产生错位章节。
        parts.push('<p>', escapeHtml(block.text || ''), '</p>');
      }
    }
    parts.push('</section>');
  }
  parts.push('</body></html>');
  return new TextEncoder().encode(parts.join(''));
}

function safeTransferFileName(title) {
  const base = String(title || '未命名')
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .trim()
    .slice(0, 80) || '未命名';
  return `${base}.html`;
}

let transferLibrarySelection = new Set();
let librarySendWaiter = null;
let libraryBatchActive = false;

function syncTransferLibrarySelectionUi() {
  if (!el.transferLibrarySend) return;
  const count = transferLibrarySelection.size;
  el.transferLibrarySend.disabled = count === 0;
  el.transferLibrarySend.textContent = count > 0 ? `发送所选书籍（${count} 本）` : '发送所选书籍';
  if (el.transferLibrarySelectAll) {
    const total = (state.books || []).length;
    el.transferLibrarySelectAll.textContent = total > 0 && count >= total ? '取消全选' : '全选';
  }
  el.transferLibraryList.querySelectorAll('.transfer-library-item').forEach((item) => {
    const selected = transferLibrarySelection.has(item.dataset.bookId);
    item.classList.toggle('selected', selected);
    item.setAttribute('aria-pressed', String(selected));
  });
}

function updateTransferLibraryPicker() {
  if (!el.transferLibraryList) return;
  el.transferLibraryList.replaceChildren();
  transferLibrarySelection = new Set();
  const books = (state.books || []).slice();
  if (!books.length) {
    const empty = document.createElement('p');
    empty.className = 'settings-footnote';
    empty.textContent = '书架里还没有书。';
    el.transferLibraryList.append(empty);
    syncTransferLibrarySelectionUi();
    return;
  }
  for (const book of books) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'transfer-library-item';
    button.dataset.bookId = book.id;
    button.setAttribute('aria-pressed', 'false');
    const wrap = document.createElement('span');
    wrap.className = 'transfer-library-item-title';
    const strong = document.createElement('strong');
    strong.textContent = book.title || '未命名';
    const meta = document.createElement('span');
    meta.textContent = `${(book.chapters || []).length} 章 · ${book.format || '书库'} · 应用内打包`;
    wrap.append(strong, meta);
    const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    check.setAttribute('class', 'icon transfer-library-check');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-check');
    check.append(use);
    button.append(wrap, check);
    button.addEventListener('click', () => {
      if (transferLibrarySelection.has(book.id)) transferLibrarySelection.delete(book.id);
      else transferLibrarySelection.add(book.id);
      syncTransferLibrarySelectionUi();
    });
    el.transferLibraryList.append(button);
  }
  syncTransferLibrarySelectionUi();
}

function toggleTransferLibrarySelectAll() {
  const books = state.books || [];
  const allSelected = books.length > 0 && books.every((book) => transferLibrarySelection.has(book.id));
  transferLibrarySelection = allSelected ? new Set() : new Set(books.map((book) => book.id));
  syncTransferLibrarySelectionUi();
}

function openTransferLibraryPicker() {
  updateTransferLibraryPicker();
  el.transferLibraryPicker.hidden = false;
}

function closeTransferLibraryPicker() {
  if (el.transferLibraryPicker) el.transferLibraryPicker.hidden = true;
}

function waitForLibrarySendDone() {
  return new Promise((resolve) => {
    librarySendWaiter = resolve;
    window.setTimeout(() => {
      if (librarySendWaiter === resolve) {
        librarySendWaiter = null;
        resolve({ ok: false, message: '发送超时' });
      }
    }, 60000);
  });
}

function resolveLibrarySendDone(ok, message) {
  if (!librarySendWaiter) return false;
  const resolve = librarySendWaiter;
  librarySendWaiter = null;
  resolve({ ok: Boolean(ok), message: String(message || '') });
  return true;
}

async function sendLibraryBooks(books) {
  if (!books.length) return;
  const target = (el.transferTarget.value || '').trim();
  if (!target) {
    showToast('请填写接收端地址');
    el.transferTarget.focus();
    return;
  }
  if (!window.MojuanNative || typeof window.MojuanNative.beginLibraryUpload !== 'function') {
    el.transferSendStatus.className = 'settings-footnote is-error';
    el.transferSendStatus.textContent = '从书架直传仅在安卓 App 内可用。';
    return;
  }
  closeTransferLibraryPicker();
  updateSetting({ transferTarget: target });
  libraryBatchActive = true;
  let okCount = 0;
  const failures = [];
  const total = books.length;
  for (let index = 0; index < total; index += 1) {
    const book = books[index];
    const title = book.title || '未命名';
    el.transferSendStatus.className = 'settings-footnote is-sending';
    el.transferSendStatus.textContent = `正在打包 (${index + 1}/${total})《${title}》…`;
    try {
      const bytes = buildBookHtml(book);
      if (!bytes.length) throw new Error('这本书没有可发送的内容');
      const name = safeTransferFileName(title);
      if (!nativeBridge('beginLibraryUpload', target, name, bytes.length)) {
        throw new Error('接收端地址格式不正确，或无法创建临时文件');
      }
      const chunkSize = 384 * 1024;
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const sub = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
        let binary = '';
        for (let i = 0; i < sub.length; i += 0x8000) {
          binary += String.fromCharCode.apply(null, sub.subarray(i, i + 0x8000));
        }
        if (!nativeBridge('appendLibraryUpload', btoa(binary))) {
          throw new Error('写入打包文件失败');
        }
        const percent = Math.min(100, Math.round(((offset + sub.length) / bytes.length) * 100));
        el.transferSendStatus.textContent = `正在打包 (${index + 1}/${total})《${title}》… ${percent}%`;
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      el.transferSendStatus.textContent = `正在发送 (${index + 1}/${total})《${title}》…`;
      const waitDone = waitForLibrarySendDone();
      nativeBridge('finishLibraryUpload');
      const result = await waitDone;
      if (result.ok) okCount += 1;
      else failures.push(`${title}：${result.message || '发送失败'}`);
    } catch (error) {
      nativeBridge('stopSendingFiles');
      failures.push(`${title}：${String((error && error.message) || '发送失败')}`);
    }
  }
  libraryBatchActive = false;
  if (okCount === total) {
    el.transferSendStatus.className = 'settings-footnote';
    el.transferSendStatus.textContent = `已全部发送成功（${okCount}/${total} 本），对方正在导入。`;
    showToast(`已发送 ${okCount} 本`);
  } else if (okCount > 0) {
    el.transferSendStatus.className = 'settings-footnote is-error';
    el.transferSendStatus.textContent = `已发送 ${okCount}/${total} 本；${failures[0] || '部分失败'}`;
    showToast(`已发送 ${okCount} 本，部分失败`);
  } else {
    el.transferSendStatus.className = 'settings-footnote is-error';
    el.transferSendStatus.textContent = failures[0] || '发送失败';
    showToast('发送失败');
  }
}

function sendToTargetDevice() {
  const target = (el.transferTarget.value || '').trim();
  if (!target) {
    showToast('请填写接收端地址');
    el.transferTarget.focus();
    return;
  }
  const result = nativeBridge('pickFilesToSend', target);
  if (result === undefined) {
    el.transferSendStatus.className = 'settings-footnote is-error';
    el.transferSendStatus.textContent = '浏览器版不支持应用内发送；请让接收方开启传书页，用本机浏览器扫码上传。';
    return;
  }
  if (!result) {
    el.transferSendStatus.className = 'settings-footnote is-error';
    el.transferSendStatus.textContent = '地址格式不正确：只支持同一 Wi-Fi 下的私有地址，例如 192.168.1.8:8080。';
    showToast('接收端地址格式不正确');
    return;
  }
  updateSetting({ transferTarget: target });
  el.transferSendStatus.className = 'settings-footnote is-sending';
  el.transferSendStatus.textContent = '请选择要发送的书籍文件…';
}

window.__mojuanSendStatus = (text) => {
  if (!el.transferSendStatus) return;
  el.transferSendStatus.className = 'settings-footnote is-sending';
  el.transferSendStatus.textContent = String(text || '');
};

window.__mojuanSendDone = (ok, message) => {
  const text = String(message || (ok ? '发送完成' : '发送失败'));
  if (resolveLibrarySendDone(ok, text)) return;
  if (!el.transferSendStatus) return;
  const cancelled = /未选择|取消/.test(text);
  el.transferSendStatus.className = `settings-footnote${ok || cancelled ? '' : ' is-error'}`;
  el.transferSendStatus.textContent = text;
  if (!cancelled) showToast(ok ? '发送成功' : '发送失败');
};

async function importIncomingFile(id, name) {
  try {
    const response = await fetch(`/__incoming/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('读取失败');
    const blob = await response.blob();
    const file = new File([blob], name || '未命名', { type: blob.type || 'application/octet-stream' });
    // handleFiles 内部会按书名规则解析并弹出「导入成功 / 导入失败」
    await handleFiles([file]);
    if (state.transfer.active) {
      state.transfer.received = (state.transfer.received || 0) + 1;
      el.transferStatus.textContent = `已接收 ${state.transfer.received} 本，继续等待上传…`;
    }
  } catch {
    showToast('导入失败');
  } finally {
    nativeBridge('deleteIncoming', String(id));
  }
}

async function processIncomingQueue() {
  if (state.incomingBusy) return;
  state.incomingBusy = true;
  while (state.incomingQueue.length) {
    const item = state.incomingQueue.shift();
    await importIncomingFile(item.id, item.name);
  }
  state.incomingBusy = false;
}

window.__mojuanIncoming = (id, name) => {
  if (!id) return;
  state.incomingQueue.push({ id: String(id), name: String(name || '') });
  processIncomingQueue();
};

function processPendingIncoming() {
  const raw = nativeBridge('getPendingIncoming');
  if (!raw) return;
  let list = null;
  try { list = JSON.parse(String(raw)); } catch { list = null; }
  if (!Array.isArray(list) || !list.length) return;
  list.forEach((item) => state.incomingQueue.push({ id: String(item.id), name: String(item.name || '') }));
  processIncomingQueue();
}

/* -------------------------------------------------------------------------- */
/* 健康阅读（原生负责强制退出与禁开计时；这里只做设置界面与状态显示）           */
/* -------------------------------------------------------------------------- */

function isValidReadMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= 720;
}

function isValidBanMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= 1440;
}

function parseHealthInputs() {
  const read = Number(el.healthReadMinutes.value);
  const ban = Number(el.healthBanMinutes.value);
  const validRead = isValidReadMinutes(read);
  const validBan = isValidBanMinutes(ban);
  el.healthReadMinutes.classList.toggle('invalid', !validRead);
  el.healthBanMinutes.classList.toggle('invalid', !validBan);
  return { read, ban, valid: validRead && validBan };
}

function healthSummaryText() {
  const h = state.health;
  if (h && h.enabled) return `阅读 ${h.readMinutes} 分钟 · 暂停 ${h.banMinutes} 分钟`;
  return '未启用';
}

function updateHealthStatus() {
  if (!el.healthStatus) return;
  const h = state.health;
  if (!h || !h.enabled) {
    el.healthStatus.textContent = '未启用';
    el.healthStatus.classList.remove('is-enabled');
    return;
  }
  const usedMin = Math.max(0, Math.floor((Number(h.usedMs) || 0) / 60000));
  const remainMin = Math.max(0, Math.ceil((Number(h.readingRemainingMs) || 0) / 60000));
  el.healthStatus.textContent = `已启用 · 已读 ${usedMin} 分钟 · 本次剩余约 ${remainMin} 分钟`;
  el.healthStatus.classList.add('is-enabled');
}

function refreshHealthState() {
  const nativeState = (() => {
    const raw = nativeBridge('getHealthState');
    if (raw === undefined) return null;
    try { return JSON.parse(String(raw)); } catch { return null; }
  })();
  state.health = nativeState || {
    enabled: Boolean(state.settings.healthEnabled),
    readMinutes: Number(state.settings.healthReadMinutes) || 30,
    banMinutes: Number(state.settings.healthBanMinutes) || 10,
    usedMs: 0,
    readingRemainingMs: (Number(state.settings.healthReadMinutes) || 30) * 60000,
    banned: false,
    banRemainingMs: 0,
    reading: false,
  };
  const h = state.health;
  if (el.healthEnabledSwitch) {
    el.healthEnabledSwitch.classList.toggle('on', Boolean(h.enabled));
    el.healthEnabledSwitch.setAttribute('aria-checked', String(Boolean(h.enabled)));
    el.healthReadMinutes.value = String(h.readMinutes || 30);
    el.healthBanMinutes.value = String(h.banMinutes || 10);
    el.healthReadMinutes.classList.remove('invalid');
    el.healthBanMinutes.classList.remove('invalid');
  }
  updateHealthStatus();
  updateSettingsSummary();
}

async function applyHealthConfig(enable, showFeedback = true) {
  const parsed = parseHealthInputs();
  if (enable && !parsed.valid) {
    if (showFeedback) showToast('请先填写有效的阅读时长和暂停使用时长');
    return false;
  }
  const read = parsed.valid ? parsed.read : (state.health?.readMinutes || 30);
  const ban = parsed.valid ? parsed.ban : (state.health?.banMinutes || 10);
  const result = nativeBridge('setHealthConfig', Boolean(enable), read, ban);
  if (result === false) {
    if (showFeedback) showToast('设置无效：阅读 1–720 分钟，暂停 1–1440 分钟');
    return false;
  }
  if (result === undefined) {
    // 浏览器版仅保存偏好，强制退出与禁开依赖安卓原生壳
    state.health = {
      enabled: Boolean(enable), readMinutes: read, banMinutes: ban,
      usedMs: 0, readingRemainingMs: read * 60000, banned: false, banRemainingMs: 0, reading: false,
    };
    state.settings = sanitizeSettings({ ...state.settings, healthEnabled: Boolean(enable), healthReadMinutes: read, healthBanMinutes: ban });
    scheduleSettingsSave();
    refreshHealthState();
    if (enable && showFeedback) showToast('已保存；强制退出与禁开在安卓 App 内生效');
    if (!enable && showFeedback) showToast('健康阅读已关闭');
    return true;
  }
  state.settings = sanitizeSettings({
    ...state.settings,
    healthEnabled: Boolean(enable),
    healthReadMinutes: read,
    healthBanMinutes: ban,
  });
  scheduleSettingsSave();
  refreshHealthState();
  if (showFeedback) {
    showToast(enable ? `健康阅读已启用：阅读 ${read} 分钟，暂停 ${ban} 分钟` : '健康阅读已关闭');
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* 设置页：根列表与子页面导航                                                    */
/* -------------------------------------------------------------------------- */

function updateSettingsSummary() {
  if (!el.rootValueAppearance) return;
  const s = state.settings;
  el.rootValueAppearance.textContent = APPEARANCE_LABELS[s.appearance] || '跟随系统';
  el.rootValueShelf.textContent = SHELF_LAYOUT_LABELS[s.shelfLayout] || '桌面版';
  el.rootValueHealth.textContent = healthSummaryText();
  el.rootValueTransfer.textContent = state.transfer.active ? '接收中' : '未开启';
  el.rootValueFormats.textContent = '14 类已接入';
}

function openSettingsSubpage(name, trigger) {
  const page = document.querySelector(`.settings-subpage[data-settings-panel="${name}"]`);
  if (!page) return;
  closeSettingsSubpage({ restoreFocus: false, instant: true });
  state.openSettingsSubpage = name;
  state.settingsTrigger = trigger || document.activeElement;
  page.hidden = false;
  page.setAttribute('aria-hidden', 'false');
  el.settingsRoot.setAttribute('aria-hidden', 'true');
  el.settingsRoot.setAttribute('inert', '');
  void page.offsetWidth;
  page.classList.add('open');
  const back = page.querySelector('[data-settings-back]');
  if (back) back.focus({ preventScroll: true });
  if (name === 'health') refreshHealthState();
  else if (name === 'transfer') {
    el.transferHint.textContent = defaultTransferHint();
    if (document.activeElement !== el.transferTarget) el.transferTarget.value = state.settings.transferTarget || '';
  }
}

function closeSettingsSubpage(options = {}) {
  const name = state.openSettingsSubpage;
  if (!name) return;
  state.openSettingsSubpage = null;
  const page = document.querySelector(`.settings-subpage[data-settings-panel="${name}"]`);
  if (page) {
    page.classList.remove('open');
    page.setAttribute('aria-hidden', 'true');
    window.clearTimeout(state.settingsBackTimer);
    if (options.instant) {
      page.hidden = true;
    } else {
      state.settingsBackTimer = window.setTimeout(() => {
        if (state.openSettingsSubpage !== name) page.hidden = true;
      }, prefersReducedMotion() ? 0 : 290);
    }
  }
  el.settingsRoot.removeAttribute('inert');
  el.settingsRoot.removeAttribute('aria-hidden');
  if (name === 'transfer') {
    nativeBridge('stopSendingFiles');
    closeTransferLibraryPicker();
    stopTransfer();
    el.transferSendStatus.className = 'settings-footnote';
    el.transferSendStatus.textContent = '先在另一台设备打开「设置 › 传书 › 开启接收」，把它显示的地址（例如 192.168.1.8:8080）填到这里，再选择手机里的书籍文件发送。';
  }
  if (options.restoreFocus !== false) {
    const trigger = state.settingsTrigger;
    if (trigger && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  state.settingsTrigger = null;
}

function setActiveTab(tab) {
  const isSettings = tab === 'settings';
  state.activeTab = isSettings ? 'settings' : 'library';
  el.libraryView.hidden = isSettings;
  el.settingsView.hidden = !isSettings;
  document.querySelectorAll('.tab-btn').forEach((button) => {
    const active = button.dataset.tab === state.activeTab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  closeSettingsSubpage({ restoreFocus: false, instant: true });
  if (isSettings) {
    refreshHealthState();
    updateSettingsSummary();
    el.transferHint.textContent = defaultTransferHint();
  } else {
    stopTransfer();
  }
}

window.__mojuanInsets = (top, bottom, left, right) => {
  const root = document.documentElement.style;
  const val = (v) => `${Math.max(0, Number(v) || 0)}px`;
  root.setProperty('--sat', val(top));
  root.setProperty('--sab', val(bottom));
  root.setProperty('--sal', val(left));
  root.setProperty('--sar', val(right));
};

/* -------------------------------------------------------------------------- */
/* 事件绑定                                                                    */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  [el.importBtnTop, el.importBtn, el.importBtnInline, el.importBtnEmpty].forEach((button) => {
    button.addEventListener('click', triggerFilePicker);
  });
  el.fileInput.addEventListener('change', () => {
    handleFiles(el.fileInput.files);
  });

  el.legacyReimportBtn.addEventListener('click', () => triggerFilePicker());

  el.continueBtn.addEventListener('click', () => {
    if (el.continueBtn.dataset.bookId) openBook(el.continueBtn.dataset.bookId);
  });

  // 长按进入多选：pointer 事件统一处理触摸与鼠标，移动超过 12px 视为滚动而取消
  el.bookGrid.addEventListener('pointerdown', (event) => {
    if (state.selectionMode) return;
    const card = event.target.closest('.book-card[data-book-id]');
    if (!card || event.target.closest('.book-menu-btn, .book-menu')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    state.pressStart = { x: event.clientX, y: event.clientY };
    state.longPressFired = false;
    cancelLongPress();
    state.longPressTimer = window.setTimeout(() => {
      state.longPressFired = true;
      state.longPressTimer = 0;
      enterSelection(card.dataset.bookId);
    }, 460);
  });
  el.bookGrid.addEventListener('pointermove', (event) => {
    if (!state.pressStart || !state.longPressTimer) return;
    if (Math.abs(event.clientX - state.pressStart.x) > 12 || Math.abs(event.clientY - state.pressStart.y) > 12) cancelLongPress();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => {
    el.bookGrid.addEventListener(type, () => {
      cancelLongPress();
      state.pressStart = null;
    });
  });
  el.bookGrid.addEventListener('contextmenu', (event) => {
    const card = event.target.closest('.book-card[data-book-id]');
    if (!card) return;
    event.preventDefault();
    state.longPressFired = true;
    if (!state.selectionMode) enterSelection(card.dataset.bookId);
  });

  el.selectAllBtn.addEventListener('click', () => {
    state.books.forEach((book) => state.selected.add(book.id));
    updateSelectionUI();
  });
  el.selectCancelBtn.addEventListener('click', exitSelection);
  el.selectDeleteBtn.addEventListener('click', deleteSelected);

  el.bookGrid.addEventListener('click', (event) => {
    if (state.longPressFired) {
      state.longPressFired = false;
      return;
    }
    if (state.selectionMode) {
      const card = event.target.closest('.book-card[data-book-id]');
      if (card) toggleSelected(card.dataset.bookId);
      return;
    }
    const target = event.target;
    const addButton = target.closest('.add-book-btn');
    if (addButton) {
      triggerFilePicker();
      return;
    }
    const menuButton = target.closest('.book-menu-btn');
    if (menuButton) {
      event.stopPropagation();
      toggleMenu(menuButton.closest('.book-card'));
      return;
    }
    const actionButton = target.closest('.book-menu [data-action]');
    if (actionButton) {
      event.stopPropagation();
      handleBookAction(actionButton.dataset.action, actionButton.closest('.book-card'));
      return;
    }
    const openButton = target.closest('.book-open');
    if (openButton) {
      openBook(openButton.closest('.book-card').dataset.bookId);
    }
  });

  el.backBtn.addEventListener('click', closeReader);
  el.readerScroll.addEventListener('scroll', onReaderScroll, { passive: true });
  el.readerScroll.addEventListener('click', onReaderTap);
  el.readerScroll.addEventListener('pointerdown', onReaderPointerDown, { passive: true });
  el.readerScroll.addEventListener('pointerup', onReaderPointerUp, { passive: true });
  el.readerScroll.addEventListener('pointercancel', () => { readerGesture = null; }, { passive: true });

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (resizeRaf) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      updateColumnWidth();
      syncPageWidthControl();
      updateProgressTrackSize();
      if (state.currentBook) updateProgressFromScroll();
    });
  });

  document.querySelectorAll('[data-panel]').forEach((button) => {
    button.addEventListener('click', () => openPanel(button.dataset.panel));
  });
  document.querySelectorAll('[data-close-panel]').forEach((button) => {
    button.addEventListener('click', () => closePanels());
  });
  el.sheetBackdrop.addEventListener('click', () => closePanels());

  el.tocList.addEventListener('click', (event) => {
    const item = event.target.closest('.toc-item');
    if (item) jumpToChapter(Number(item.dataset.index));
  });

  el.searchInput.addEventListener('input', scheduleSearch);
  el.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      window.clearTimeout(state.searchTimer);
      runSearch(el.searchInput.value);
    }
  });
  el.searchResults.addEventListener('click', (event) => {
    const result = event.target.closest('.search-result');
    if (!result) return;
    closePanels({ restoreFocus: false });
    renderChapter(Number(result.dataset.chapterIndex), { highlightBlock: Number(result.dataset.blockIndex) });
    focusReader();
  });

  el.addMarkBtn.addEventListener('click', addBookmark);
  el.marksList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const item = button.closest('.mark-item');
    if (item) handleMarkAction(button.dataset.action, item.dataset.markId);
  });

  el.themeOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-theme-choice]');
    if (button) updateSetting({ theme: button.dataset.themeChoice });
  });
  el.fontOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-font-choice]');
    if (button) updateSetting({ font: button.dataset.fontChoice });
  });
  el.turnOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-turn-choice]');
    if (button) updateSetting({ turnMode: button.dataset.turnChoice });
  });
  el.landscapeLayoutOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-landscape-layout-choice]');
    if (button) updateSetting({ landscapeLayout: button.dataset.landscapeLayoutChoice });
  });
  el.fontSizeRange.addEventListener('input', () => previewSetting(
    { fontSize: Number(el.fontSizeRange.value) }, el.fontSizeValue, `${Math.round(Number(el.fontSizeRange.value))}px`));
  el.lineHeightRange.addEventListener('input', () => previewSetting(
    { lineHeight: Number(el.lineHeightRange.value) / 10 }, el.lineHeightValue, (Number(el.lineHeightRange.value) / 10).toFixed(1)));
  el.paraGapRange.addEventListener('input', () => previewSetting(
    { paraGap: Number(el.paraGapRange.value) / 10 }, el.paraGapValue, `${(Number(el.paraGapRange.value) / 10).toFixed(1)}em`));
  el.pageWidthRange.addEventListener('input', () => previewSetting(
    { pageWidth: Number(el.pageWidthRange.value) }, el.pageWidthValue, `${Math.round(Number(el.pageWidthRange.value))}px`));

  // 松手时才应用排版（一次重排），并保存设置
  el.fontSizeRange.addEventListener('change', () => updateSetting({ fontSize: Number(el.fontSizeRange.value) }));
  el.lineHeightRange.addEventListener('change', () => updateSetting({ lineHeight: Number(el.lineHeightRange.value) / 10 }));
  el.paraGapRange.addEventListener('change', () => updateSetting({ paraGap: Number(el.paraGapRange.value) / 10 }));
  el.pageWidthRange.addEventListener('change', () => updateSetting({ pageWidth: Number(el.pageWidthRange.value) }));

  document.querySelectorAll('.tab-btn').forEach((button) => {
    button.addEventListener('click', () => setActiveTab(button.dataset.tab));
  });
  document.querySelectorAll('[data-settings-page]').forEach((button) => {
    button.addEventListener('click', () => openSettingsSubpage(button.dataset.settingsPage, button));
  });
  document.querySelectorAll('[data-settings-back]').forEach((button) => {
    button.addEventListener('click', () => closeSettingsSubpage());
  });

  el.appearanceOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-appearance-choice]');
    if (button) updateSetting({ appearance: button.dataset.appearanceChoice });
  });
  el.shelfLayoutOptions.addEventListener('click', (event) => {
    const button = event.target.closest('[data-shelf-layout-choice]');
    if (button) updateSetting({ shelfLayout: button.dataset.shelfLayoutChoice });
  });

  bindProgressSeek();

  el.brightnessRange.addEventListener('input', () => {
    const value = Number(el.brightnessRange.value) / 100;
    state.settings = sanitizeSettings({ ...state.settings, brightness: value });
    applyBrightness();
    scheduleSettingsSave();
  });
  el.brightnessRange.addEventListener('change', () => {
    updateSetting({ brightness: Number(el.brightnessRange.value) / 100 });
  });

  el.transferStart.addEventListener('click', startTransfer);
  el.transferOffline.addEventListener('click', startOfflineTransfer);
  el.transferStop.addEventListener('click', stopTransfer);
  el.transferSend.addEventListener('click', sendToTargetDevice);
  el.transferLibraryOpen.addEventListener('click', openTransferLibraryPicker);
  el.transferLibraryClose.addEventListener('click', closeTransferLibraryPicker);
  el.transferLibrarySelectAll.addEventListener('click', toggleTransferLibrarySelectAll);
  el.transferLibrarySend.addEventListener('click', () => {
    const selected = (state.books || []).filter((book) => transferLibrarySelection.has(book.id));
    sendLibraryBooks(selected);
  });
  el.transferTarget.addEventListener('change', () => {
    updateSetting({ transferTarget: el.transferTarget.value.trim().slice(0, 80) });
  });

  el.healthEnabledSwitch.addEventListener('click', () => {
    const next = !(state.health && state.health.enabled);
    applyHealthConfig(next, true);
  });
  const commitHealthInputs = () => {
    const parsed = parseHealthInputs();
    if (!parsed.valid) return;
    const enabled = Boolean(state.health && state.health.enabled);
    applyHealthConfig(enabled, false);
  };
  el.healthReadMinutes.addEventListener('change', commitHealthInputs);
  el.healthBanMinutes.addEventListener('change', commitHealthInputs);

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.book-menu') && !event.target.closest('.book-menu-btn')) closeAllMenus();
  });

  document.addEventListener('keydown', (event) => {
    const key = event.key;
    if (key === 'Escape') {
      if (state.openSettingsSubpage) {
        closeSettingsSubpage();
        return;
      }
      if (state.activeTab === 'settings' && el.settingsView && !el.settingsView.hidden) {
        setActiveTab('library');
        return;
      }
      if (state.selectionMode) {
        exitSelection();
        return;
      }
      if (!el.dropOverlay.hidden) {
        el.dropOverlay.hidden = true;
        state.dragDepth = 0;
        return;
      }
      if (document.querySelector('.book-card.menu-open')) {
        closeAllMenus();
        return;
      }
      if (state.activePanel) {
        closePanels();
        return;
      }
      if (state.chromeHidden) {
        setChromeHidden(false);
        return;
      }
      return;
    }

    if (!el.readerView.hidden) {
      if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'f') {
        event.preventDefault();
        if (state.activePanel !== 'search') openPanel('search');
        else el.searchInput.focus({ preventScroll: true });
        return;
      }
      if (state.activePanel) return;
      const tag = (event.target && event.target.tagName ? event.target.tagName : '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || event.target.isContentEditable) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (key === 'ArrowLeft') {
        event.preventDefault();
        if (!isPagedTurn()) navigateChapter(-1);
        else turnPage(-1);
      } else if (key === 'ArrowRight') {
        event.preventDefault();
        if (!isPagedTurn()) navigateChapter(1);
        else turnPage(1);
      } else if (key === 'ArrowUp' || key === 'PageUp') {
        event.preventDefault();
        if (!isPagedTurn()) scrollByPage(-1);
        else turnPage(-1);
      } else if (key === 'ArrowDown' || key === 'PageDown' || key === ' ') {
        event.preventDefault();
        if (!isPagedTurn()) scrollByPage(1);
        else turnPage(1);
      }
    }
  });

  // 拖拽导入
  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    if (!el.readerView.hidden) return;
    state.dragDepth += 1;
    el.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (event) => {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = el.readerView.hidden ? 'copy' : 'none';
  });
  window.addEventListener('dragleave', (event) => {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0) el.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    state.dragDepth = 0;
    el.dropOverlay.hidden = true;
    if (!el.readerView.hidden) {
      showToast('先回到书架，再把文件拖进来');
      return;
    }
    handleFiles(event.dataTransfer.files);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (state.currentBook) persistProgress().catch(() => {});
    if (state.transfer.active) stopTransfer();
  });
  window.addEventListener('pagehide', () => {
    if (state.currentBook) persistProgress().catch(() => {});
    if (state.transfer.active) stopTransfer();
  });
}

/* -------------------------------------------------------------------------- */
/* 启动                                                                        */
/* -------------------------------------------------------------------------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(window.location.protocol)) return;
  // APK 内的页面通过 https://reader.local 由原生层本地拦截提供，不注册 Service Worker。
  if (window.location.hostname === 'reader.local' || new URLSearchParams(window.location.search).has('native')) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {
    /* 离线缓存不阻塞阅读 */
  });
}

/** 同步阅读器开关给原生层，决定音量键是否由页面接管（浏览器端无桥时静默忽略）。 */
function syncNativeReaderState(active) {
  try { window.MojuanNative?.setReaderActive?.(Boolean(active)); } catch { /* 非安卓壳环境 */ }
}

/** 一次性把旧版本导入的书名（文件内元数据 / 带扩展名）整理成文件名。 */
async function migrateTitlesFromFileName() {
  try {
    if (await db.getMeta('titleFromNameV4')) return;
    let migrated = 0;
    for (const book of state.books) {
      if (!book.sourceName) continue;
      const fromName = cleanTitleFromFile(book.sourceName);
      if (book.title === fromName) continue;
      await db.renameBook(book.id, fromName);
      book.title = fromName;
      migrated += 1;
    }
    await db.setMeta('titleFromNameV4', { done: true, at: Date.now() });
    if (migrated) {
      await refreshLibrary();
      showToast(`已按文件名整理 ${migrated} 本书名`, { duration: 4000 });
    }
  } catch { /* 迁移失败不影响正常阅读 */ }
}

/** 旧版 PDF 只把扫描页存成文字占位，原始文件字节未入库，无法自动重解析。
 *  标记这些书，由阅读器内提示引导用户重新导入同名原文件后替换。 */
const LEGACY_PDF_PLACEHOLDER = '本页无可提取文字';
async function migrateLegacyPdfBooks() {
  try {
    let changed = 0;
    for (const book of state.books) {
      const legacy = (book.chapters || []).some((chapter) => (chapter.blocks || []).some(
        (block) => block.type !== 'img' && typeof block.text === 'string'
          && block.text.includes(LEGACY_PDF_PLACEHOLDER),
      ));
      if (Boolean(book.needsReimport) === legacy) continue;
      book.needsReimport = legacy;
      await db.putBook(book);
      changed += 1;
    }
    if (changed) await refreshLibrary();
    return changed;
  } catch { return 0; }
}

async function init() {
  cacheDom();
  Object.values(el.panels).forEach((panel) => panel.setAttribute('inert', ''));
  bindEvents();
  setActiveTab('library');
  applySettingsToDom();
  state.appearanceQuery = window.matchMedia('(prefers-color-scheme: dark)');
  if (state.appearanceQuery && typeof state.appearanceQuery.addEventListener === 'function') {
    state.appearanceQuery.addEventListener('change', () => {
      if (state.settings.appearance === 'auto') applyThemeForContext();
    });
  }

  try {
    const storedSettings = await db.getMeta('settings');
    state.settings = sanitizeSettings(storedSettings);
    applySettingsToDom();
    refreshHealthState();

    let books = await db.getAllBooks();
    const progressRows = await db.getAllProgress();
    state.progress = new Map(progressRows.map((row) => [row.bookId, row]));
    const seeded = await db.getMeta('seededSample');
    if (!books.length && !seeded) {
      const sample = createSampleBook();
      await db.putBook(sample);
      await db.setMeta('seededSample', true);
      books = [sample];
    }
    state.books = books;
    syncNativeReaderState(false);
    await refreshLibrary();
    await migrateTitlesFromFileName();
    await migrateLegacyPdfBooks();
    processPendingIncoming();
    registerServiceWorker();
  } catch (error) {
    console.error(error);
    showToast('本地书库初始化失败，请检查浏览器的存储权限', { duration: 5000 });
    renderLibrary();
    updateStats();
    updateContinueButton();
  }
}

/** 原生音量键直连翻页：不经过 KeyboardEvent，避开 WebView 对物理键的 key 映射差异。
 *  音量上键传 -1（上一页），音量下键传 1（下一页）。 */
window.__mojuanTurn = (direction) => {
  const now = Date.now();
  if (now - (window.__mojuanTurn.lastCall || 0) < 140) return;  // 防重复事件连翻
  window.__mojuanTurn.lastCall = now;
  if (!state.currentBook || state.activePanel) return;
  const dir = direction > 0 ? 1 : -1;
  if (!isPagedTurn()) scrollByPage(dir);
  else turnPage(dir);
};

init();
