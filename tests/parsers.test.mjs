import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  decodeText,
  splitTxtIntoChapters,
  parseTxt,
  readZip,
  readZipEntry,
  countChars,
  cleanTitleFromFile,
  stringHash,
  __test__,
} from '../src/parsers.js';

function fixtureArrayBuffer(name) {
  const buffer = fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

test('decodeText: UTF-8 BOM', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('序章\n风从海上来。')]);
  const out = decodeText(bytes);
  assert.equal(out.encoding, 'UTF-8');
  assert.equal(out.text, '序章\n风从海上来。');
});

test('decodeText: UTF-16LE BOM', () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('第一章 潮声', 'utf16le')]);
  const out = decodeText(bytes);
  assert.equal(out.encoding, 'UTF-16LE');
  assert.equal(out.text, '第一章 潮声');
});

test('decodeText: falls back to GB18030 for legacy Chinese TXT', () => {
  const bytes = Uint8Array.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x0a, 0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7]);
  const out = decodeText(bytes);
  assert.equal(out.encoding, 'GB18030');
  assert.equal(out.text, '第一章\n你好世界');
});

test('splitTxtIntoChapters: headings, preamble and paragraphs', () => {
  const text = [
    '海边札记',
    '某某',
    '',
    '第一章 初见',
    '　　这是第一段。',
    '　　这是第二段。',
    '第二章：再见',
    '　　这是第三段。',
    '尾声',
    '　　最后一段。',
  ].join('\n');
  const chapters = splitTxtIntoChapters(text);
  assert.deepEqual(chapters.map((c) => c.title), ['卷首', '第一章 初见', '第二章：再见', '尾声']);
  assert.deepEqual(chapters[0].blocks.map((b) => b.text), ['海边札记', '某某']);
  assert.deepEqual(chapters[1].blocks.map((b) => b.text), ['这是第一段。', '这是第二段。']);
  assert.equal(chapters[2].blocks[0].text, '这是第三段。');
  assert.equal(chapters[3].blocks[0].text, '最后一段。');
  assert.deepEqual(chapters.map((c) => c.id), ['c0', 'c1', 'c2', 'c3']);
});

test('splitTxtIntoChapters: prose mentions of chapter numbers are not headings', () => {
  const text = '他翻到第一章。\n那页写着：第一章并不难。\n后来他才明白，故事从第二章才真正开始。';
  const chapters = splitTxtIntoChapters(text);
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].title, '正文');
  assert.equal(chapters[0].blocks.length, 3);
});

test('splitTxtIntoChapters: English chapter headings', () => {
  const chapters = splitTxtIntoChapters('Chapter 1 The Harbor\nFog.\nChapter 2 The Bell\nRing.');
  assert.deepEqual(chapters.map((c) => c.title), ['Chapter 1 The Harbor', 'Chapter 2 The Bell']);
});

test('splitTxtIntoChapters: long heading-less book is chunked without losing text', () => {
  const paragraphs = Array.from({ length: 360 }, (_, i) => `第${String(i).padStart(3, '0')}段。海风穿过旧窗，把书页翻到了一行很远的字。`);
  const chapters = splitTxtIntoChapters(paragraphs.join('\n'));
  assert.ok(chapters.length > 1, 'should split into multiple reading chunks');
  assert.equal(chapters[0].title, '第 1 节');
  const textOfChapters = chapters.flatMap((c) => c.blocks.map((b) => b.text)).join('\n');
  assert.equal(textOfChapters, paragraphs.join('\n'));
});

test('splitTxtIntoChapters: an overlong single line is preserved exactly', () => {
  const line = '这是一段没有任何换行、长度远远超过一个阅读块上限的文字。'.repeat(500);
  const chapters = splitTxtIntoChapters(line);
  assert.ok(chapters.length > 1);
  assert.equal(chapters.flatMap((c) => c.blocks.map((b) => b.text)).join(''), line);
});

test('parseTxt: metadata and character count', () => {
  const bytes = new TextEncoder().encode('第一章 起风\n风来了。\n第二章 落雨\n雨也来了。');
  const book = parseTxt(bytes, '海边的书.txt');
  assert.equal(book.title, '海边的书');
  assert.equal(book.author, '未知作者');
  assert.equal(book.format, 'txt');
  assert.equal(book.encoding, 'UTF-8');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.charCount, 9);
  assert.ok(book.id.startsWith('book-'));
  assert.equal(countChars(book.chapters), book.charCount);
});

test('parseTxt: empty file raises a helpful error', () => {
  assert.throws(() => parseTxt(new Uint8Array(), '空白.txt'), /没有可读的正文/);
});

test('metadata helpers', () => {
  assert.equal(cleanTitleFromFile('雾港来信.EPUB'), '雾港来信');
  assert.equal(cleanTitleFromFile(''), '未命名');
  assert.equal(stringHash('墨卷'), stringHash('墨卷'));
  assert.notEqual(stringHash('墨卷'), stringHash('另一本书'));
  assert.equal(__test__.resolvePath('OEBPS/text/ch1.xhtml', '../Images/图 1.jpg'), 'OEBPS/Images/图 1.jpg');
  assert.equal(__test__.resolvePath('OEBPS/content.opf', 'https://example.com/a.jpg'), '');
  assert.equal(__test__.normalizePath('a/./b/../c'), 'a/c');
});

test('readZip / readZipEntry: reads EPUB central directory and inflates entries', async () => {
  const zip = await readZip(fixtureArrayBuffer('test-book.epub'));
  for (const name of ['mimetype', 'META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/text/ch1.xhtml', 'OEBPS/images/inline.png']) {
    assert.ok(zip.entries.has(name), `missing ${name}`);
  }
  const mimetype = new TextDecoder().decode(await readZipEntry(zip, 'mimetype'));
  assert.equal(mimetype, 'application/epub+zip');

  const container = new TextDecoder().decode(await readZipEntry(zip, 'META-INF/container.xml'));
  assert.match(container, /OEBPS\/content\.opf/);

  const chapter = new TextDecoder().decode(await readZipEntry(zip, 'OEBPS/text/ch1.xhtml'));
  assert.match(chapter, /第一章 雾起/);
  assert.match(chapter, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const image = await readZipEntry(zip, 'OEBPS/images/inline.png');
  assert.deepEqual(Array.from(image.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
  assert.equal(await readZipEntry(zip, 'OEBPS/does-not-exist.txt'), null);
});

test('readZip: invalid input is rejected with a clear error', async () => {
  await assert.rejects(() => readZip(new ArrayBuffer(8)), /文件过小/);
  const noise = new Uint8Array(128).fill(0x41);
  await assert.rejects(() => readZip(noise.buffer), /ZIP 目录/);
});
