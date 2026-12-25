/** PDF —— Mozilla pdf.js（Apache-2.0），预编译发行版随包本地加载。
 *  有文字层的页面保留文字块（可搜索）；扫描/图片型页面用 pdf.js 自身渲染成页图。 */
import { makeBook, chaptersFromPages, textToBlocks } from './common.js';

const MIN_TEXT_CHARS = 24;              // 有效文字少于此值视为图片型页
const MAX_RENDER_PAGES = 160;            // 最多渲染页数，避免超大 PDF 阻塞
const MAX_RENDER_EDGE = 1400;            // 单页渲染最长边（px），控制内存
const MAX_TOTAL_BYTES = 24 * 1024 * 1024; // 页图总预算

let library;
function ensureWithResolvers() {
  if (typeof Promise.withResolvers === 'function') return;
  // pdf.js 4.x 使用该标准 API；老版本 WebView 需要补齐（兼容垫片，非解析逻辑）。
  Promise.withResolvers = function withResolvers() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}
async function pdfjs() {
  if (!library) {
    library = import('../vendor/pdfjs/pdf.min.mjs').then((lib) => {
      ensureWithResolvers();
      lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/worker-entry.mjs', import.meta.url).href;
      return lib;
    });
  }
  return library;
}

/** 用 pdf.js 把一页绘制到 canvas 并导出为本地 JPEG data URL。 */
async function renderPageImage(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(1.8, MAX_RENDER_EDGE / Math.max(base.width, base.height, 1));
  const viewport = page.getViewport({ scale: Math.max(0.2, scale) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const src = canvas.toDataURL('image/jpeg', 0.78);
  canvas.width = 0;
  canvas.height = 0;
  return src && src.length > 100 ? src : null;
}

export async function parsePdf(buffer, fileName) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pages = [];
  let imageBytes = 0;
  let rendered = 0;

  for (let number = 1; number <= doc.numPages; number += 1) {
    const page = await doc.getPage(number);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if (typeof item.str !== 'string') continue;
      text += item.str;
      if (item.hasEOL) text += '\n';
    }
    const blocks = textToBlocks(text);
    const meaningful = text.replace(/\s/g, '').length;

    if (meaningful >= MIN_TEXT_CHARS) {
      pages.push(blocks);
    } else if (rendered < MAX_RENDER_PAGES && imageBytes < MAX_TOTAL_BYTES) {
      // 图片型 / 扫描页：显示整页图像，而不是占位提示
      let src = null;
      try { src = await renderPageImage(page); } catch { src = null; }
      if (src) {
        imageBytes += src.length;
        rendered += 1;
        pages.push([{ type: 'img', src, alt: `第 ${number} 页` }]);
      } else {
        pages.push([{ type: 'p', text: `［第 ${number} 页渲染失败，可能是加密或不受支持的 PDF 内容］` }]);
      }
    } else {
      pages.push([{ type: 'p', text: `［第 ${number} 页为图像，已超出本地渲染预算］` }]);
    }
    page.cleanup();
  }

  let title = '';
  let author = '';
  try {
    const info = (await doc.getMetadata()).info || {};
    title = info.Title || '';
    author = info.Author || '';
  } catch { /* 元数据缺失不影响正文 */ }
  await doc.destroy();
  return makeBook({
    title, author, format: 'pdf', sourceName: fileName,
    chapters: chaptersFromPages(pages),
  });
}
