/** MOBI / AZW3 / AZW —— foliate-js 的 mobi.js（MIT），纯 JS 无外部依赖。 */
import { makeBook, htmlToBlocks, fileLike } from './common.js';
import { unzlibSync } from '../vendor/fflate.js';
import { isMOBI, MOBI } from '../vendor/foliate/mobi.js';

export async function parseMobi(buffer, fileName) {
  const file = fileLike(buffer, fileName);
  if (!await isMOBI(file)) throw new Error('不是有效的 MOBI / AZW3 文件');
  const book = await new MOBI({ unzlib: unzlibSync }).open(file);
  const sections = book.sections || [];
  const chapters = [];
  const toc = book.toc || [];
  const labelFor = (index) => {
    const flat = [];
    const walk = (items) => items.forEach((item) => { flat.push(item); walk(item.subitems || []); });
    walk(toc);
    return flat.find((item) => String(item.href || '').includes(String(index)))?.label || '';
  };

  for (const [index, section] of sections.entries()) {
    let doc;
    try {
      if (section.createDocument) doc = await section.createDocument();
      else continue;
    } catch { continue; }
    const body = doc?.body || doc?.documentElement;
    if (!body) continue;
    const imageSrc = async (src) => {
      if (!book.resolveHref || !src) return null;
      return null;
    };
    const blocks = await htmlToBlocks(body.innerHTML, imageSrc);
    if (!blocks.length) continue;
    chapters.push({
      id: `c${chapters.length}`,
      title: labelFor(index) || blocks.find((b) => b.type === 'h')?.text?.slice(0, 64) || `第 ${chapters.length + 1} 节`,
      blocks,
    });
  }
  const meta = book.metadata || {};
  return makeBook({
    title: typeof meta.title === 'string' ? meta.title : '',
    author: typeof meta.author === 'string' ? meta.author : (Array.isArray(meta.author) ? meta.author.join('、') : ''),
    format: /\.azw3?$/i.test(fileName) ? 'azw3' : 'mobi',
    sourceName: fileName,
    chapters,
  });
}
