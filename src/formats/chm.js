/** CHM —— CHMKit（MIT），浏览器 ESM 发行版随包本地加载。 */
import { makeBook, htmlToBlocks, blocksToChapters } from './common.js';

const MAX_PAGES = 400;

export async function parseChm(buffer, fileName) {
  const { CHMReader } = await import('../vendor/chmkit/index.mjs');
  const reader = await CHMReader.open(buffer, {
    maxFileSize: 16 * 1024 * 1024,
    maxCacheBytes: 32 * 1024 * 1024,
  });
  try {
    const names = reader.listFiles().filter((name) => /\.(html?|xhtml)$/i.test(name));
    const toc = reader.getTOC?.() || [];
    const chapters = [];
    for (const name of names.slice(0, MAX_PAGES)) {
      let html;
      try { html = reader.readHTML(name); } catch { continue; }
      if (!html) continue;
      const blocks = await htmlToBlocks(html);
      if (!blocks.length) continue;
      const label = name.split('/').pop().replace(/\.(html?|xhtml)$/i, '');
      chapters.push({ id: `c${chapters.length}`, title: label || `第 ${chapters.length + 1} 节`, blocks });
    }
    if (toc.length && chapters.length) chapters[0].title = String(toc[0].label || toc[0].name || chapters[0].title);
    return makeBook({ format: 'chm', sourceName: fileName, chapters });
  } finally {
    reader.close();
  }
}
