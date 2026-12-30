/*
 * X阅读器 · 本地书籍解析
 * 浏览器标准 API：TextDecoder / DOMParser；EPUB 的 raw deflate 解压使用随包的 fflate。
 * 所有解析都在本机完成，不联网。
 */

import { inflateSync } from './vendor/fflate.js';

const TXT_HEADING = /^(?:第[0-9０-９零〇一二三四五六七八九十百千万两]{1,12}[章节回卷部篇集](?:[\s：:、.\-—][^\n]{0,48})?|(?:序章|序言|楔子|引子|前言|后记|尾声|终章|番外篇?)(?:[\s：:、.\-—][^\n]{0,40})?|Chapter\s+[0-9IVXLC]+(?:[\s:.：\-—][^\n]{0,48})?)\s*$/i;

export const MIME_IMAGE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function uid(prefix = 'id') {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `${prefix}-${cryptoObj.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function cleanTitleFromFile(fileName) {
  return String(fileName || '未命名')
    .replace(/\.fb2\.zip$/i, '')
    .replace(/\.[a-z][a-z0-9]{0,9}$/i, '')
    .replace(/[_]+/g, ' ')
    .trim() || '未命名';
}

export function countChars(chapters) {
  let total = 0;
  for (const chapter of chapters) {
    for (const block of chapter.blocks) {
      if (block.type !== 'img') total += (block.text || '').length;
    }
  }
  return total;
}

export function stringHash(input) {
  let h = 2166136261;
  const text = String(input || '');
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* -------------------------------------------------------------------------- */
/* TXT                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 解码本地字节串：BOM 优先，其次严格 UTF-8，最后 GB18030。
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {{text: string, encoding: string}}
 */
export function decodeText(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''), encoding: 'UTF-8' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, ''), encoding: 'UTF-16LE' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length);
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      swapped[i] = bytes[i + 1];
      swapped[i + 1] = bytes[i];
    }
    return { text: new TextDecoder('utf-16le').decode(swapped), encoding: 'UTF-16BE' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'GB18030' };
  }
}

function tidyLine(line) {
  return String(line)
    .replace(/\u00a0/g, ' ')
    .replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}

function isTxtHeading(line) {
  const value = tidyLine(line);
  if (!value || value.length > 64) return false;
  return TXT_HEADING.test(value);
}

function splitLongLine(line, limit) {
  const pieces = [];
  let rest = line;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = -1;
    for (let i = window.length - 1; i > Math.floor(limit * 0.55); i -= 1) {
      if ('。！？!?；;，,、 '.includes(window[i])) {
        cut = i + 1;
        break;
      }
    }
    if (cut < 1) cut = limit;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/**
 * 无章节标题时按段落边界切分为易读的块，避免大文件一次渲染几十万字。
 */
function chunkParagraphs(paragraphs, limit = 4200) {
  const chunks = [];
  let current = [];
  let currentLen = 0;
  const flush = () => {
    if (current.length) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
  };
  for (const raw of paragraphs) {
    for (const piece of splitLongLine(raw, limit)) {
      if (currentLen > 0 && currentLen + piece.length > limit) flush();
      current.push(piece);
      currentLen += piece.length;
    }
  }
  flush();
  return chunks;
}

/**
 * 将整本 TXT 文本切分为章节（含纯文本的有标题/无标题两种情况）。
 * @param {string} text
 * @returns {{title: string, blocks: {type: string, text?: string}[], id: string}[]}
 */
export function splitTxtIntoChapters(text) {
  const normalized = String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '');
  const lines = normalized.split('\n');
  const headingIndexes = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isTxtHeading(lines[i])) headingIndexes.push(i);
  }

  const chapters = [];

  if (headingIndexes.length > 0) {
    const preface = [];
    for (let i = 0; i < headingIndexes[0]; i += 1) {
      const line = tidyLine(lines[i]);
      if (line) preface.push(line);
    }
    if (preface.length) {
      chapters.push({
        title: '卷首',
        blocks: preface.map((p) => ({ type: 'p', text: p })),
      });
    }

    for (let h = 0; h < headingIndexes.length; h += 1) {
      const start = headingIndexes[h];
      const end = h + 1 < headingIndexes.length ? headingIndexes[h + 1] : lines.length;
      const title = tidyLine(lines[start]).replace(/\s+/g, ' ');
      const paragraphs = [];
      for (let i = start + 1; i < end; i += 1) {
        const line = tidyLine(lines[i]);
        if (line) paragraphs.push(line);
      }
      if (!paragraphs.length) continue;
      chapters.push({
        title,
        blocks: paragraphs.map((p) => ({ type: 'p', text: p })),
      });
    }
  } else {
    const paragraphs = [];
    for (const line of lines) {
      const clean = tidyLine(line);
      if (clean) paragraphs.push(clean);
    }
    const chunks = chunkParagraphs(paragraphs);
    chunks.forEach((chunk, index) => {
      chapters.push({
        title: chunks.length === 1 ? '正文' : `第 ${index + 1} 节`,
        blocks: chunk.map((p) => ({ type: 'p', text: p })),
      });
    });
  }

  if (!chapters.length) throw new Error('这本 TXT 里没有可读的正文');
  chapters.forEach((chapter, index) => { chapter.id = `c${index}`; });
  return chapters;
}

/**
 * 解析 TXT 字节。
 * @param {ArrayBuffer|Uint8Array} input
 * @param {string} fileName
 */
export function parseTxt(input, fileName) {
  const decoded = decodeText(input);
  const chapters = splitTxtIntoChapters(decoded.text);
  const now = Date.now();
  const chars = countChars(chapters);
  return {
    id: uid('book'),
    title: cleanTitleFromFile(fileName),
    author: '未知作者',
    format: 'txt',
    encoding: decoded.encoding,
    sourceName: String(fileName || ''),
    chapters,
    cover: null,
    charCount: chars,
    addedAt: now,
    updatedAt: now,
  };
}

/* -------------------------------------------------------------------------- */
/* EPUB: ZIP                                                                  */
/* -------------------------------------------------------------------------- */

function findEndOfCentralDirectory(view, dataLength) {
  const minimum = Math.max(0, dataLength - 22 - 0xffff);
  for (let p = dataLength - 22; p >= minimum; p -= 1) {
    if (view.getUint32(p, true) === 0x06054b50) return p;
  }
  return -1;
}

/**
 * 读取 ZIP 中央目录，返回只读索引；不会解压到磁盘。
 * @param {ArrayBuffer} buffer
 */
export async function readZip(buffer) {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (data.length < 22) throw new Error('文件过小，不是有效的 EPUB');
  const eocd = findEndOfCentralDirectory(view, data.length);
  if (eocd < 0) throw new Error('没有找到 ZIP 目录，文件可能不是 EPUB');
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const total = view.getUint16(eocd + 10, true);
  let cdSize = view.getUint32(eocd + 12, true);
  let cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0) throw new Error('暂未支持分卷 ZIP/EPUB');
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('暂未支持 ZIP64 格式的 EPUB');
  }

  const entries = new Map();
  const decoder = new TextDecoder('utf-8');
  let p = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (p + 46 > data.length || view.getUint32(p, true) !== 0x02014b50) {
      throw new Error('EPUB 的 ZIP 中央目录损坏');
    }
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const uncompressedSize = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const nameBytes = data.subarray(p + 46, p + 46 + nameLength);
    const name = decoder.decode(nameBytes).replace(/\\/g, '/').replace(/^\/+/, '');
    entries.set(name, { name, flags, method, compressedSize, uncompressedSize, localOffset });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return { data, view, entries };
}

export function getEntryBuffer(zip, name) {
  const entry = zip.entries.get(name);
  if (!entry) return null;
  if (entry.flags & 0x1) throw new Error(`EPUB 中的 ${entry.name} 已加密，请先导出为无加密 EPUB`);
  const p = entry.localOffset;
  if (p + 30 > zip.data.length || zip.view.getUint32(p, true) !== 0x04034b50) {
    throw new Error(`EPUB 条目头损坏：${entry.name}`);
  }
  const nameLength = zip.view.getUint16(p + 26, true);
  const extraLength = zip.view.getUint16(p + 28, true);
  const start = p + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > zip.data.length) throw new Error(`EPUB 条目被截断：${entry.name}`);
  return { bytes: zip.data.subarray(start, end), entry };
}

/**
 * 读取并解压单个 ZIP 条目（原始字节尚未解码为文本）。
 */
export async function readZipEntry(zip, name, { maxBytes = 16 * 1024 * 1024 } = {}) {
  const found = getEntryBuffer(zip, name);
  if (!found) return null;
  const { bytes, entry } = found;
  if (entry.uncompressedSize > maxBytes) throw new Error(`EPUB 条目过大：${entry.name}`);
  if (entry.method === 0) return bytes.slice();
  if (entry.method !== 8) throw new Error(`暂未支持该 EPUB 压缩方式（${entry.method}）：${entry.name}`);
  let out;
  try {
    // 使用随包 fflate 而不是 DecompressionStream('deflate-raw')，
    // 后者在 Chromium 100 等旧版浏览器中尚不可用。
    out = inflateSync(bytes, { out: entry.uncompressedSize > 0 ? new Uint8Array(entry.uncompressedSize) : undefined });
  } catch (error) {
    throw new Error(`EPUB 压缩数据损坏：${entry.name}`);
  }
  if (entry.uncompressedSize && out.length !== entry.uncompressedSize) {
    throw new Error(`EPUB 条目长度不一致：${entry.name}`);
  }
  if (out.length > maxBytes) throw new Error(`EPUB 条目解压后过大：${entry.name}`);
  return out;
}

/* -------------------------------------------------------------------------- */
/* EPUB: XML 与路径                                                           */
/* -------------------------------------------------------------------------- */

function byLocalName(root, name) {
  const wanted = name.toLowerCase();
  return Array.from(root.getElementsByTagName('*')).filter((el) => (el.localName || el.nodeName).toLowerCase() === wanted);
}

function parseMarkup(text) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, 'application/xml');
  if (!byLocalName(xml, 'parsererror').length) return xml;
  return parser.parseFromString(text, 'text/html');
}

function dirname(path) {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index + 1);
}

function normalizePath(path) {
  const parts = [];
  for (const part of String(path).replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function decodePathPart(path) {
  try { return decodeURIComponent(path); } catch { return path; }
}

function resolvePath(baseFile, href) {
  const clean = String(href || '').split('#')[0].split('?')[0];
  if (!clean) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return '';
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* 保留原始路径 */ }
  return normalizePath(dirname(baseFile) + decoded);
}

function textOf(el) {
  return String(el?.textContent || '').replace(/\s+/g, ' ').trim();
}

/* -------------------------------------------------------------------------- */
/* EPUB: 图片                                                                 */
/* -------------------------------------------------------------------------- */

function sniffImageMime(bytes) {
  if (!bytes || bytes.length < 12) return '';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return '';
}

function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function imageDataUrl(zip, path, budget) {
  if (!path) return null;
  const bytes = await readZipEntry(zip, path, { maxBytes: 6 * 1024 * 1024 });
  if (!bytes || !bytes.length) return null;
  const mime = sniffImageMime(bytes);
  if (!MIME_IMAGE.has(mime)) return null;
  budget.imageBytes += bytes.length;
  if (budget.imageBytes > 18 * 1024 * 1024) return null;
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/* -------------------------------------------------------------------------- */
/* EPUB: 章节内容                                                             */
/* -------------------------------------------------------------------------- */

const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'svg', 'math', 'nav', 'noscript', 'template', 'audio', 'video', 'iframe', 'object', 'canvas', 'form', 'button', 'input', 'select', 'textarea']);
const CONTAINER_TAGS = new Set(['body', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'figure', 'figcaption', 'center']);
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'pre', 'table', 'dl', 'dt', 'dd', 'ul', 'ol', 'hr']);

function tagName(node) {
  return (node.localName || node.nodeName || '').toLowerCase();
}

function chapterImageRefs(element, chapterPath) {
  return Array.from(element.querySelectorAll ? element.querySelectorAll('img') : [])
    .map((img) => {
      const src = img.getAttribute('src') || '';
      return { path: resolvePath(chapterPath, src), alt: (img.getAttribute('alt') || '').trim() };
    })
    .filter((item) => item.path);
}

/**
 * 递归遍历 XHTML DOM，只产出受控的文本/图片块。
 * 原始 HTML 永远不会通过 innerHTML 进入阅读页面。
 */
function extractBlocks(body, chapterPath) {
  const blocks = [];
  let pending = '';

  const flush = () => {
    const text = pending.replace(/\s+/g, ' ').trim();
    pending = '';
    if (text) blocks.push({ type: 'p', text });
  };

  const addLeaf = (el, type = 'p') => {
    const own = el.cloneNode(true);
    for (const img of own.querySelectorAll ? own.querySelectorAll('img') : []) img.remove();
    for (const br of own.querySelectorAll ? own.querySelectorAll('br') : []) br.replaceWith('\n');
    const text = String(own.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) blocks.push({ type, text });
    for (const ref of chapterImageRefs(el, chapterPath)) {
      if (ref.path) blocks.push({ type: 'img', path: ref.path, alt: ref.alt });
    }
  };

  const walk = (node) => {
    if (node.nodeType === 3) { // text
      pending += node.nodeValue || '';
      return;
    }
    if (node.nodeType !== 1) return;
    const name = tagName(node);
    if (SKIP_TAGS.has(name)) return;

    if (name === 'br') { pending += '\n'; return; }
    if (name === 'img') {
      flush();
      const path = resolvePath(chapterPath, node.getAttribute('src') || '');
      if (path) blocks.push({ type: 'img', path, alt: (node.getAttribute('alt') || '').trim() });
      return;
    }
    if (/^h[1-6]$/.test(name)) {
      flush();
      const text = textOf(node);
      if (text) blocks.push({ type: 'h', text });
      return;
    }
    if (name === 'p') { flush(); addLeaf(node, 'p'); return; }
    if (name === 'li') {
      flush();
      const own = node.cloneNode(true);
      own.querySelectorAll?.('p, img').forEach((child) => child.remove());
      const text = textOf(own);
      if (text) blocks.push({ type: 'p', text: '· ' + text });
      for (const ref of chapterImageRefs(node, chapterPath)) {
        if (ref.path) blocks.push({ type: 'img', path: ref.path, alt: ref.alt });
      }
      return;
    }
    if (name === 'blockquote') { flush(); addLeaf(node, 'quote'); return; }
    if (name === 'pre') { flush(); addLeaf(node, 'quote'); return; }
    if (name === 'tr') {
      flush();
      const cells = Array.from(node.children || []).map((cell) => textOf(cell)).filter(Boolean);
      if (cells.length) blocks.push({ type: 'p', text: cells.join('  ｜  ') });
      return;
    }
    if (name === 'table') {
      flush();
      for (const row of Array.from(node.querySelectorAll('tr'))) {
        const cells = Array.from(row.children || []).map((cell) => textOf(cell)).filter(Boolean);
        if (cells.length) blocks.push({ type: 'p', text: cells.join('  ｜  ') });
      }
      return;
    }

    if (CONTAINER_TAGS.has(name) || name === 'ul' || name === 'ol' || name === 'dl') {
      flush();
      for (const child of Array.from(node.childNodes)) walk(child);
      flush();
      return;
    }

    const hasBlockChild = Array.from(node.children || []).some((child) => BLOCK_TAGS.has(tagName(child)) || CONTAINER_TAGS.has(tagName(child)));
    if (hasBlockChild) {
      flush();
      for (const child of Array.from(node.childNodes)) walk(child);
      flush();
    } else {
      // 行内元素：把文字并入当前段落，不单独成段。
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 1 && tagName(child) === 'img') {
          const path = resolvePath(chapterPath, child.getAttribute('src') || '');
          if (path) {
            // 图片打断段落，但保留已累积文本。
            const text = pending.replace(/\s+/g, ' ').trim();
            if (text) { flush(); blocks.push({ type: 'p', text }); }
            blocks.push({ type: 'img', path, alt: (child.getAttribute('alt') || '').trim() });
          }
        } else {
          walk(child);
        }
      }
    }
  };

  walk(body);
  flush();
  return blocks;
}

/* -------------------------------------------------------------------------- */
/* EPUB: 目录与主流程                                                         */
/* -------------------------------------------------------------------------- */

async function buildTocMap(zip, opfPath, manifest, decoder) {
  const map = new Map();

  // EPUB 2 NCX
  const ncxItem = Array.from(manifest.values()).find((item) => item.mediaType === 'application/x-dtbncx+xml');
  if (ncxItem) {
    try {
      const bytes = await readZipEntry(zip, ncxItem.path);
      if (bytes) {
        const doc = parseMarkup(decoder.decode(bytes));
        for (const nav of byLocalName(doc, 'navpoint')) {
          const label = byLocalName(nav, 'text')[0];
          const content = byLocalName(nav, 'content')[0] || nav.querySelector?.('content');
          const src = content?.getAttribute('src') || '';
          const path = resolvePath(ncxItem.path, src);
          if (path && label) map.set(path, textOf(label));
        }
      }
    } catch { /* 目录损坏不阻断正文导入 */ }
  }

  // EPUB 3 Navigation Document
  const navItem = Array.from(manifest.values()).find((item) => /\bnav\b/.test(item.properties || ''));
  if (navItem) {
    try {
      const bytes = await readZipEntry(zip, navItem.path);
      if (bytes) {
        const doc = parseMarkup(decoder.decode(bytes));
        const navs = byLocalName(doc, 'nav');
        const tocNav = navs.find((nav) => {
          const type = nav.getAttribute('epub:type') || nav.getAttributeNS?.('http://www.idpf.org/2007/ops', 'type') || '';
          return /toc/.test(type) || nav.getAttribute('role') === 'doc-toc';
        }) || navs[0];
        for (const anchor of Array.from(tocNav?.querySelectorAll('a[href]') || [])) {
          const label = textOf(anchor);
          const path = resolvePath(navItem.path, anchor.getAttribute('href') || '');
          if (path && label) map.set(path, label);
        }
      }
    } catch { /* 同上 */ }
  }

  // 删除指向 OPF 自身等无效项
  if (map.has(opfPath)) map.delete(opfPath);
  return map;
}

/**
 * 解析 EPUB 文件为X阅读器书籍对象。
 * @param {ArrayBuffer} buffer
 * @param {string} fileName
 */
export async function parseEpub(buffer, fileName) {
  const zip = await readZip(buffer);
  const decoder = new TextDecoder('utf-8');

  const containerBytes = await readZipEntry(zip, 'META-INF/container.xml', { maxBytes: 512 * 1024 });
  if (!containerBytes) throw new Error('EPUB 缺少 META-INF/container.xml');
  const container = parseMarkup(decoder.decode(containerBytes));
  const rootfile = byLocalName(container, 'rootfile')[0];
  const opfRaw = rootfile?.getAttribute('full-path');
  if (!opfRaw) throw new Error('EPUB 没有声明 OPF 主文档');
  const opfPath = normalizePath(decodePathPart(opfRaw));
  const opfBytes = await readZipEntry(zip, opfPath, { maxBytes: 2 * 1024 * 1024 });
  if (!opfBytes) throw new Error(`EPUB 缺少主文档：${opfPath}`);
  const opf = parseMarkup(decoder.decode(opfBytes));
  if (byLocalName(opf, 'parsererror').length) throw new Error('EPUB 的 OPF 主文档格式损坏');

  const manifest = new Map();
  for (const item of byLocalName(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (!id || !href) continue;
    manifest.set(id, {
      id,
      href,
      path: resolvePath(opfPath, href),
      mediaType: (item.getAttribute('media-type') || '').toLowerCase(),
      properties: item.getAttribute('properties') || '',
    });
  }

  const spineRefs = byLocalName(opf, 'itemref');
  const orderedItems = [];
  for (const ref of spineRefs) {
    if ((ref.getAttribute('linear') || '').toLowerCase() === 'no') continue;
    const item = manifest.get(ref.getAttribute('idref'));
    if (item) orderedItems.push(item);
  }
  if (!orderedItems.length) throw new Error('EPUB 没有可读取的 spine 正文');

  const metadata = byLocalName(opf, 'metadata')[0] || opf;
  const title = textOf(byLocalName(metadata, 'title')[0]) || cleanTitleFromFile(fileName);
  const creators = byLocalName(metadata, 'creator').map(textOf).filter(Boolean);
  const author = Array.from(new Set(creators)).join('、') || '未知作者';

  let cover = null;
  try {
    const metaCover = byLocalName(opf, 'meta').find((m) => (m.getAttribute('name') || '').toLowerCase() === 'cover');
    const coverId = metaCover?.getAttribute('content');
    const coverItem = Array.from(manifest.values()).find((item) => /\bcover-image\b/.test(item.properties))
      || (coverId ? manifest.get(coverId) : null);
    if (coverItem && coverItem.path) {
      cover = await imageDataUrl(zip, coverItem.path, { imageBytes: 0 });
    }
  } catch { cover = null; }

  const toc = await buildTocMap(zip, opfPath, manifest, decoder);
  const chapters = [];
  const imageBudget = { imageBytes: 0 };
  const imageCache = new Map();

  for (const item of orderedItems) {
    if (!/\.(xhtml|html|htm)$/i.test(item.path) && !/html/.test(item.mediaType)) continue;
    if (item.path === opfPath) continue;
    let bytes;
    try {
      bytes = await readZipEntry(zip, item.path, { maxBytes: 12 * 1024 * 1024 });
    } catch {
      continue;
    }
    if (!bytes) continue;
    const doc = parseMarkup(decoder.decode(bytes));
    const body = byLocalName(doc, 'body')[0] || byLocalName(doc, 'html')[0] || doc.documentElement;
    if (!body) continue;

    let blocks = extractBlocks(body, item.path);
    const firstHeadingIndex = blocks.findIndex((block) => block.type === 'h');
    let chapterTitle = toc.get(item.path) || '';
    if (firstHeadingIndex >= 0) {
      chapterTitle = chapterTitle || blocks[firstHeadingIndex].text;
      blocks.splice(firstHeadingIndex, 1);
    }
    if (!blocks.length) continue;
    if (!chapterTitle) chapterTitle = `第 ${chapters.length + 1} 章`;

    const resolvedBlocks = [];
    for (const block of blocks) {
      if (block.type === 'img') {
        if (!imageCache.has(block.path)) {
          let dataUrl = null;
          try { dataUrl = await imageDataUrl(zip, block.path, imageBudget); } catch { dataUrl = null; }
          imageCache.set(block.path, dataUrl);
        }
        const src = imageCache.get(block.path);
        if (src) resolvedBlocks.push({ type: 'img', src, alt: block.alt || '' });
        else if (block.alt) resolvedBlocks.push({ type: 'p', text: `［插图：${block.alt}］` });
      } else if (block.text) {
        resolvedBlocks.push({ type: block.type, text: block.text });
      }
    }
    if (!resolvedBlocks.length) continue;
    chapters.push({ id: `c${chapters.length}`, title: chapterTitle, blocks: resolvedBlocks });
  }

  if (!chapters.length) throw new Error('EPUB 中没有解析到可读正文');

  const now = Date.now();
  return {
    id: uid('book'),
    title,
    author,
    format: 'epub',
    sourceName: String(fileName || ''),
    chapters,
    cover,
    charCount: countChars(chapters),
    addedAt: now,
    updatedAt: now,
  };
}

/**
 * 根据扩展名分派导入器。
 * 扩展格式使用 src/vendor/ 下的开源解析库，按需动态加载，不影响核心模块的 Node 单元测试。
 */
export async function parseBookFile(file) {
  const name = file.name || '';
  const buffer = await file.arrayBuffer();
  let book = null;
  if (/\.epub$/i.test(name) || file.type === 'application/epub+zip') {
    book = await parseEpub(buffer, name);
  } else if (/\.txt$/i.test(name) || file.type === 'text/plain') {
    book = await parseTxt(buffer, name);
  } else {
    const { parseExternalFormat } = await import('./formats/index.js');
    book = await parseExternalFormat(buffer, name);
  }
  if (!book) {
    throw new Error('请选择受支持的书籍格式（TXT / EPUB / PDF / DOC / DOCX / RTF / ODT / MOBI / AZW3 / FB2 / CBZ / CBR / CHM / MD / HTML）');
  }
  // 书名一律来自文件名，不使用文件内元数据（元数据可能缺失、乱码或与文件名不符）。
  book.title = cleanTitleFromFile(name);
  return book;
}

export const __test__ = { resolvePath, normalizePath, chunkParagraphs, splitLongLine, isTxtHeading };
