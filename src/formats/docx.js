/** DOCX —— mammoth.js（BSD-2-Clause），浏览器预编译版随包本地加载。 */
import { makeBook, blocksToChapters, htmlToBlocks, loadScript } from './common.js';

let script;
export async function parseDocx(buffer, fileName) {
  if (!script) {
    script = loadScript(new URL('../vendor/mammoth/mammoth.browser.min.js', import.meta.url).href);
  }
  await script;
  const mammoth = globalThis.mammoth;
  if (!mammoth) throw new Error('DOCX 解析库未正确加载');
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  const blocks = await htmlToBlocks(result.value);
  return makeBook({
    format: 'docx', sourceName: fileName,
    chapters: blocksToChapters(blocks),
  });
}
