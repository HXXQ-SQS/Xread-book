/**
 * 格式适配层公共工具。
 *
 * 本目录不含任何格式解析器：解析全部由 src/vendor/ 下的开源库完成，
 * 这里只负责把开源库的输出（HTML / 文本 / 图片）转换成X阅读器的书籍对象，
 * 并沿用 EPUB 已有的「受控 DOM 块」安全渲染策略。
 */
import { uid, cleanTitleFromFile, countChars } from '../parsers.js';

const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NAV', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META',
  'HEAD', 'SVG', 'CANVAS', 'FORM', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT',
  'AUDIO', 'VIDEO', 'NOSCRIPT', 'TEMPLATE',
]);
const BLOCK_TAGS = /^(P|DIV|SECTION|ARTICLE|H[1-6]|LI|BLOCKQUOTE|TR|TD|TH|PRE|UL|OL|TABLE|BR|HR|FIGURE|FIGCAPTION|ADDRESS|MAIN|HEADER|FOOTER|DL|DT|DD)$/;
const HEADING_TAGS = /^H[1-6]$/;

export function makeBook({ title, author, format, sourceName, chapters, cover = null }) {
  if (!chapters.length) throw new Error('没有解析到可读正文');
  const now = Date.now();
  return {
    id: uid('book'),
    title: title || cleanTitleFromFile(sourceName),
    author: author || '未知作者',
    format,
    sourceName: String(sourceName || ''),
    chapters,
    cover,
    charCount: countChars(chapters),
    addedAt: now,
    updatedAt: now,
  };
}

export function textToBlocks(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((line) => ({ type: 'p', text: line }));
}

/**
 * 把 HTML 字符串重建为X阅读器受控块。脚本、样式、导航与外部资源一律不进入阅读页。
 * @param {string} html
 * @param {(src: string) => Promise<string|null>} [imageSrc] 把图片引用解析为本地 data URL
 */
export async function htmlToBlocks(html, imageSrc) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const root = doc.body || doc.documentElement;
  const state = { blocks: [], buf: '', type: 'p' };

  const flush = () => {
    const text = state.buf.replace(/\s+/g, ' ').trim();
    state.buf = '';
    if (text) state.blocks.push({ type: state.type, text });
  };

  const walk = async (node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        state.buf += child.nodeValue;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag)) continue;

      if (tag === 'IMG') {
        flush();
        const raw = child.getAttribute('src') || '';
        let src = null;
        if (/^data:image\//i.test(raw)) src = raw;
        else if (imageSrc) {
          try { src = await imageSrc(raw); } catch { src = null; }
        }
        const alt = (child.getAttribute('alt') || '').trim();
        if (src) state.blocks.push({ type: 'img', src, alt });
        else if (alt) state.blocks.push({ type: 'p', text: `［插图：${alt}］` });
        continue;
      }

      const isBlock = BLOCK_TAGS.test(tag);
      if (isBlock) flush();
      const previous = state.type;
      if (HEADING_TAGS.test(tag)) state.type = 'h';
      else if (tag === 'BLOCKQUOTE') state.type = 'quote';
      await walk(child);
      if (isBlock) flush();
      state.type = previous;
    }
  };

  await walk(root);
  flush();
  return state.blocks;
}

/**
 * 按标题把扁平块序列切分为章节；无标题时按字数在段落边界分节。
 */
export function blocksToChapters(blocks, { maxChars = 6000 } = {}) {
  const chapters = [];
  let current = null;
  const push = () => {
    if (current && current.blocks.length) {
      chapters.push({
        id: `c${chapters.length}`,
        title: current.title || `第 ${chapters.length + 1} 节`,
        blocks: current.blocks,
      });
    }
    current = null;
  };
  const ensure = () => {
    if (!current) current = { title: '', blocks: [], chars: 0 };
    return current;
  };

  for (const block of blocks) {
    if (block.type === 'h' && block.text) {
      push();
      current = { title: block.text.slice(0, 64), blocks: [], chars: 0 };
      continue;
    }
    const target = ensure();
    if (target.chars > maxChars && block.type !== 'img') push(), ensure();
    target.blocks.push(block);
    target.chars += (block.text || '').length;
  }
  push();
  return chapters;
}

export function chaptersFromPages(pages, label = '第 %d 页') {
  return pages.map((blocks, index) => ({
    id: `c${index}`,
    title: label.replace('%d', String(index + 1)),
    blocks,
  }));
}

export function loadScript(url) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-vendor="${url}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve();
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', () => reject(new Error('加载解析库失败')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.dataset.vendor = url;
    script.onload = () => { script.dataset.loaded = '1'; resolve(); };
    script.onerror = () => reject(new Error('加载解析库失败'));
    document.head.append(script);
  });
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

export function fileLike(buffer, fileName) {
  return new File([buffer], fileName || 'book', { type: 'application/octet-stream' });
}
