/** Markdown —— marked 18.4.4（MIT，随包本地加载）；HTML —— 复用受控 DOM 转换层。 */
import { decodeText } from '../parsers.js';
import { makeBook, htmlToBlocks, blocksToChapters } from './common.js';
import { marked } from '../vendor/marked/marked.esm.js';

function decode(buffer) {
  return decodeText(new Uint8Array(buffer)).text;
}

export async function parseMarkdown(buffer, fileName) {
  const text = decode(buffer);
  const html = await marked.parse(text, { gfm: true, breaks: false });
  const blocks = await htmlToBlocks(html);
  return makeBook({
    format: 'md', sourceName: fileName,
    chapters: blocksToChapters(blocks),
  });
}

export async function parseHtml(buffer, fileName) {
  const text = decode(buffer);
  // 相对图片路径不解析（本地优先、零外部请求）；内嵌 data URL 图片保留。
  const blocks = await htmlToBlocks(text);
  return makeBook({
    format: 'html', sourceName: fileName,
    chapters: blocksToChapters(blocks),
  });
}
