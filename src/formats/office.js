/** RTF / ODT —— officeParser（MIT），浏览器预编译 ESM 随包本地加载。 */
import { makeBook, blocksToChapters, htmlToBlocks, fileLike } from './common.js';

let library;
async function converter() {
  if (!library) library = import('../vendor/officeparser/officeparser.browser.mjs');
  return library;
}

export async function parseOfficeFile(buffer, fileName, format) {
  const { OfficeConverter } = await converter();
  const result = await OfficeConverter.convert(fileLike(buffer, fileName), 'html', {
    parseConfig: { fileType: format, extractAttachments: true },
  });
  const html = typeof result?.value === 'string' ? result.value : '';
  const blocks = await htmlToBlocks(html);
  return makeBook({ format, sourceName: fileName, chapters: blocksToChapters(blocks) });
}
