/** CBZ / CBR —— CBZ 复用项目自带的 ZIP 读取；CBR 用 libarchive.js（MIT，libarchive WASM）。 */
import { readZip, readZipEntry } from '../parsers.js';
import { makeBook, chaptersFromPages, blobToDataUrl, fileLike } from './common.js';
import { Archive } from '../vendor/libarchive/libarchive.js';

const IMAGE_EXT = /\.(jpe?g|png|gif|bmp|webp|avif)$/i;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_TOTAL_BYTES = 48 * 1024 * 1024;

function mimeOf(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', avif: 'image/avif' }[ext] || 'image/jpeg';
}

async function toDataUrl(bytes, name) {
  return blobToDataUrl(new Blob([bytes], { type: mimeOf(name) }));
}

function pagesFromList(items, getBytes) {
  return (async () => {
    const names = items.map((x) => x.name).filter((n) => IMAGE_EXT.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) throw new Error('漫画压缩包内没有受支持的图片');
    const pages = [];
    let total = 0;
    for (const name of names) {
      if (total > MAX_TOTAL_BYTES) break;
      const bytes = await getBytes(name);
      if (!bytes || bytes.byteLength > MAX_IMAGE_BYTES) continue;
      total += bytes.byteLength;
      const src = await toDataUrl(bytes, name);
      pages.push([{ type: 'img', src, alt: name.split('/').pop() }]);
    }
    return pages;
  })();
}

export async function parseCbZ(buffer, fileName) {
  const zip = await readZip(buffer);
  const pages = await pagesFromList(
    Array.from(zip.entries.keys()).map((name) => ({ name })),
    async (name) => {
    try { return await readZipEntry(zip, name, { maxBytes: MAX_IMAGE_BYTES }); } catch { return null; }
  });
  return makeBook({ format: 'cbz', sourceName: fileName, chapters: chaptersFromPages(pages, '第 %d 页') });
}

export async function parseCbR(buffer, fileName) {
  Archive.init({ workerUrl: new URL('../vendor/libarchive/worker-bundle.js', import.meta.url).href });
  const archive = await Archive.open(fileLike(buffer, fileName));
  try {
    const extracted = await archive.extractFiles();
    const map = new Map();
    const walk = (node) => {
      for (const [name, value] of Object.entries(node || {})) {
        if (value instanceof File) map.set(name, value);
        else if (value && typeof value === 'object') walk(value);
      }
    };
    walk(extracted);
    const pages = await pagesFromList(
      Array.from(map.keys()).map((name) => ({ name })),
      async (name) => {
        const file = map.get(name);
        if (!file || file.size > MAX_IMAGE_BYTES) return null;
        return new Uint8Array(await file.arrayBuffer());
      },
    );
    return makeBook({ format: 'cbr', sourceName: fileName, chapters: chaptersFromPages(pages, '第 %d 页') });
  } finally {
    await archive.close();
  }
}
