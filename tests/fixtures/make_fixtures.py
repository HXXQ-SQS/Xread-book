#!/usr/bin/env python3
"""Build deterministic, original fixtures for parser and browser tests."""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent
OUT.mkdir(parents=True, exist_ok=True)


def png_bytes(width: int, height: int, top: str, bottom: str, accent: str) -> bytes:
    img = Image.new("RGB", (width, height), top)
    draw = ImageDraw.Draw(img)
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(int(top[1:3], 16) * (1 - t) + int(bottom[1:3], 16) * t)
        g = int(int(top[3:5], 16) * (1 - t) + int(bottom[3:5], 16) * t)
        b = int(int(top[5:7], 16) * (1 - t) + int(bottom[5:7], 16) * t)
        draw.line([(0, y), (width, y)], fill=(r, g, b))
    draw.ellipse([width * 0.62, height * 0.16, width * 0.88, height * 0.16 + width * 0.26], fill=accent)
    draw.polygon([(0, height * 0.75), (width * 0.28, height * 0.48), (width * 0.5, height * 0.68), (width * 0.72, height * 0.5), (width, height * 0.78), (width, height), (0, height)], fill=accent)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


cover = png_bytes(240, 360, "#315547", "#142a25", "#d6a862")
inline = png_bytes(420, 180, "#f0e4cc", "#d8c19a", "#b4512f")
(OUT / "cover.png").write_bytes(cover)
(OUT / "inline.png").write_bytes(inline)

container_xml = """<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""

content_opf = """<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:mojuan-test-book</dc:identifier>
    <dc:title>测试之书：雾港</dc:title>
    <dc:creator>测试作者</dc:creator>
    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="cover-image" href="images/cover.png" media-type="image/png"/>
    <item id="inline-image" href="images/inline.png" media-type="image/png"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>
"""

nav_xhtml = """<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN">
<head><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      <li><a href="text/ch1.xhtml">第一章 雾起</a></li>
      <li><a href="text/ch2.xhtml#part">第二章 留白</a></li>
      <li><a href="text/ch3.xhtml">第三章 回信</a></li>
    </ol>
  </nav>
</body>
</html>
"""

ncx_xml = """<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:mojuan-test-book"/></head>
  <docTitle><text>测试之书：雾港</text></docTitle>
  <navMap>
    <navPoint id="p1" playOrder="1"><navLabel><text>第一章 雾起</text></navLabel><content src="text/ch1.xhtml"/></navPoint>
    <navPoint id="p2" playOrder="2"><navLabel><text>第二章 留白</text></navLabel><content src="text/ch2.xhtml#part"/></navPoint>
    <navPoint id="p3" playOrder="3"><navLabel><text>第三章 回信</text></navLabel><content src="text/ch3.xhtml"/></navPoint>
  </navMap>
</ncx>
"""

ch1 = """<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>第一章</title><style>.x { color: red; }</style></head>
<body>
  <h1>第一章 雾起</h1>
  <p>　　清晨的<em>雾</em>从海面漫上来，<strong>灯塔</strong>只剩下一个模糊的影子。</p>
  <p>他把信纸折好，放进大衣内侧的口袋里。</p>
  <blockquote>潮水会记得每一封没有寄出的信。</blockquote>
  <p><img src="../images/inline.png" alt="雾港插图"/></p>
  <p>这一行含有字面量 &lt;script&gt;alert(1)&lt;/script&gt;，应当只显示为文字。</p>
  <script>window.__epubPwned = true;</script>
  <nav>这不是正文导航，应当被跳过。</nav>
  <section><h2>雾中的钟</h2><p>钟声从很远的地方传来。</p></section>
</body>
</html>
"""

ch2 = """<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>第二章</title></head>
<body>
  <h1>第二章 留白</h1>
  <p>灯塔下面有一间旧书店，门口的铜铃在风里轻轻响。</p>
  <p>她推开门，看见柜台上摊着一本没有写完的书。灯塔的光从窗格落进来，把书页照得发亮。</p>
  <ul><li>旧钟表铺</li><li>退潮后的石阶</li></ul>
  <table><tr><th>地点</th><th>线索</th></tr><tr><td>灯塔</td><td>铜铃</td></tr></table>
  <div>直接放在容器里的文字也会成为段落。</div>
</body>
</html>
"""

ch3 = """<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>第三章</title></head>
<body>
  <p>退潮以后，石阶重新露出来。</p>
  <p>他把回信压在灯塔的门缝里。灯塔，还是那座灯塔。</p>
</body>
</html>
"""

mimetype = "application/epub+zip"

epub_path = OUT / "test-book.epub"
with zipfile.ZipFile(epub_path, "w") as z:
    zi = zipfile.ZipInfo("mimetype")
    zi.compress_type = zipfile.ZIP_STORED
    z.writestr(zi, mimetype)
    z.writestr("META-INF/container.xml", container_xml, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/content.opf", content_opf, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/nav.xhtml", nav_xhtml, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/toc.ncx", ncx_xml, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/text/ch1.xhtml", ch1, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/text/ch2.xhtml", ch2, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/text/ch3.xhtml", ch3, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/images/cover.png", cover, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr("OEBPS/images/inline.png", inline, compress_type=zipfile.ZIP_DEFLATED)

(OUT / "sample-book.txt").write_text(
    """海边的书
测试作者

第一章 潮声
　　清晨，雾从海面漫上来。
　　灯塔只剩下一个模糊的影子。

第二章 留白
　　旧书店的铜铃轻轻响了一声。
　　她把信放回信封里。

第三章 回信
　　退潮以后，石阶重新露出来。
　　灯塔的钟又走了一分钟。
""",
    encoding="utf-8",
)

(OUT / "legacy-gbk.txt").write_bytes(
    "旧年手记\n\n第一章 旧码头\n　　这是一本用旧编码保存的 TXT。\n　　GB18030 也能正确读出。\n第二章 归途\n　　灯还亮着。\n".encode("gb18030")
)

print("fixtures written to", OUT)
