/**
 * 扩展格式分发表。
 * 每个条目只指向 src/vendor/ 下的开源解析库适配器，不在本项目内实现任何格式解析。
 */
const ROUTES = [
  { ext: /\.pdf$/i, format: 'pdf', module: './pdf.js', fn: 'parsePdf' },
  { ext: /\.docx$/i, format: 'docx', module: './docx.js', fn: 'parseDocx' },
  { ext: /\.(mobi|azw3?|prc|pdb)$/i, format: 'mobi', module: './mobi.js', fn: 'parseMobi' },
  { ext: /\.(fb2|fbz|fb2\.zip)$/i, format: 'fb2', module: './fb2.js', fn: 'parseFb2' },
  { ext: /\.cbz$/i, format: 'cbz', module: './comic.js', fn: 'parseCbZ' },
  { ext: /\.cbr$/i, format: 'cbr', module: './comic.js', fn: 'parseCbR' },
  { ext: /\.(cb7|cbt)$/i, format: 'cbr', module: './comic.js', fn: 'parseCbR' },
  { ext: /\.chm$/i, format: 'chm', module: './chm.js', fn: 'parseChm' },
  { ext: /\.rtf$/i, format: 'rtf', module: './office.js', fn: 'parseOfficeFile' },
  { ext: /\.odt$/i, format: 'odt', module: './office.js', fn: 'parseOfficeFile' },
  { ext: /\.doc$/i, format: 'doc', module: './doc.js', fn: 'parseDoc' },
  { ext: /\.(md|markdown|mdown|mkd|mdtext)$/i, format: 'md', module: './markup.js', fn: 'parseMarkdown' },
  { ext: /\.(html?|xhtml|mht)$/i, format: 'html', module: './markup.js', fn: 'parseHtml' },
];

export const SUPPORTED_EXTENSIONS = ROUTES.map((route) => route.ext);

export function matchFormat(fileName) {
  return ROUTES.find((route) => route.ext.test(String(fileName || ''))) || null;
}

export async function parseExternalFormat(buffer, fileName) {
  const route = matchFormat(fileName);
  if (!route) return null;
  const module = await import(route.module);
  const parse = module[route.fn];
  if (typeof parse !== 'function') throw new Error(`缺少解析器：${route.fn}`);
  if (route.module === './office.js') return parse(buffer, fileName, route.format);
  return parse(buffer, fileName);
}
