/** FB2 / FBZ —— foliate-js 的 fb2.js（MIT）。 */
import { makeBook, htmlToBlocks, fileLike, blobToDataUrl } from './common.js';
import { makeFB2 } from '../vendor/foliate/fb2.js';
import { readZip, readZipEntry } from '../parsers.js';

export async function parseFb2(buffer, fileName) {
  let blob = fileLike(buffer, fileName);
  if (/\.fbz$/i.test(fileName) || /\.fb2\.zip$/i.test(fileName)) {
    const zip = await readZip(buffer);
    const name = Array.from(zip.entries.keys()).find((n) => /\.fb2$/i.test(n));
    const bytes = name ? await readZipEntry(zip, name, { maxBytes: 32 * 1024 * 1024 }) : null;
    if (!bytes) throw new Error('FBZ 压缩包内没有 FB2 文档');
    blob = new Blob([bytes], { type: 'application/xml' });
  }
  const book = await makeFB2(blob);
  const chapters = [];
  for (const [index, section] of (book.sections || []).entries()) {
    let doc;
    try { doc = section.createDocument ? await section.createDocument() : null; } catch { continue; }
    const body = doc?.body || doc?.documentElement;
    if (!body) continue;
    const imageSrc = async (src) => {
      const name = String(src || '').replace(/^#/, '');
      const data = book.getBlob?.(name);
      return data ? blobToDataUrl(data) : null;
    };
    const blocks = await htmlToBlocks(body.innerHTML, imageSrc);
    if (!blocks.length) continue;
    chapters.push({
      id: `c${chapters.length}`,
      title: `第 ${chapters.length + 1} 节`,
      blocks,
    });
  }
  const meta = book.metadata || {};
  const authorOf = (a) => {
    if (typeof a === 'string') return a;
    if (Array.isArray(a)) return a.map(authorOf).filter(Boolean).join('、');
    return a?.name || '';
  };
  return makeBook({
    title: typeof meta.title === 'string' ? meta.title : '',
    author: authorOf(meta.author),
    format: 'fb2', sourceName: fileName, chapters,
  });
}
