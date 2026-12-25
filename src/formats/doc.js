/** 二进制 DOC —— docstream（MIT，officeParser 浏览器分支，含 legacy DOC 解析器）。 */
import { makeBook, blocksToChapters, loadScript } from './common.js';

let script;
function astToBlocks(nodes) {
  const blocks = [];
  const walk = (list) => {
    for (const node of list || []) {
      if (!node || typeof node !== 'object') continue;
      const text = typeof node.text === 'string' ? node.text : '';
      if (text.trim()) blocks.push({ type: node.type === 'heading' ? 'h' : 'p', text: text.trim() });
      else if (node.image?.data || node.image?.src) {
        blocks.push({ type: 'img', src: node.image.src || '', alt: node.image.alt || '' });
      }
      walk(node.children);
    }
  };
  walk(nodes);
  return blocks;
}

export async function parseDoc(buffer, fileName) {
  if (!script) script = loadScript(new URL('../vendor/docstream/docstream.browser.js', import.meta.url).href);
  await script;
  const api = globalThis.officeParser;
  if (!api?.parseOffice) throw new Error('DOC 解析库未正确加载');
  const ast = await api.parseOffice(buffer);
  const blocks = astToBlocks(ast?.content);
  return makeBook({ format: 'doc', sourceName: fileName, chapters: blocksToChapters(blocks) });
}
