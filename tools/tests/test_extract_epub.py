from __future__ import annotations

import json
import os
import re
import struct
import zipfile
import zlib
from pathlib import Path

import pytest

from tools.extract_epub import extract_epub, main as extract_epub_cli
from tools.rwm_schema import AnnotationSpec, ExtractedBlock

REPO_ROOT = Path(__file__).resolve().parents[2]
BUNDLED_TAO_TE_CHING_EPUB = REPO_ROOT / "books" / "tao-te-ching" / "tao-te-ching.epub"


def _minimal_png_bytes() -> bytes:
    def _chunk(chunk_type: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)

    header = b"\x89PNG\r\n\x1a\n"
    ihdr = _chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    idat = _chunk(b"IDAT", zlib.compress(b"\x00\xd8\xc8\xa8"))
    iend = _chunk(b"IEND", b"")
    return header + ihdr + idat + iend


def _write_synthetic_epub(epub_path: Path, files: dict[str, bytes | str]) -> Path:
    with zipfile.ZipFile(epub_path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        for name, content in files.items():
            raw = content.encode("utf-8") if isinstance(content, str) else content
            zf.writestr(name, raw, compress_type=zipfile.ZIP_DEFLATED)
    return epub_path


def test_deduplicates_nested_ncx_and_skips_titlepage(tmp_path: Path) -> None:
    cover_bytes = _minimal_png_bytes()
    epub_path = _write_synthetic_epub(
        tmp_path / "nested.epub",
        {
            "META-INF/container.xml": """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
""",
            "content.opf": """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>测试全书</dc:title>
    <dc:creator opf:role="aut">测试作者</dc:creator>
    <dc:language>zh</dc:language>
    <dc:identifier id="uid">urn:uuid:test-nested-001</dc:identifier>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="titlepage" href="titlepage.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="cover.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="titlepage"/>
    <itemref idref="ch1"/>
  </spine>
  <guide>
    <reference type="cover" href="titlepage.xhtml" title="Cover"/>
  </guide>
</package>
""",
            "toc.ncx": """<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <docTitle><text>测试全书</text></docTitle>
  <navMap>
    <navPoint id="np-parent" playOrder="1">
      <navLabel><text>全书总题</text></navLabel>
      <content src="ch1.xhtml"/>
      <navPoint id="np-child" playOrder="2">
        <navLabel><text>前言</text></navLabel>
        <content src="ch1.xhtml"/>
      </navPoint>
    </navPoint>
  </navMap>
</ncx>
""",
            "titlepage.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>Cover</title>
    <style type="text/css">
      @page { padding: 0pt; margin: 0pt; }
      body { text-align: center; padding: 0pt; margin: 0pt; }
    </style>
  </head>
  <body>
    <div>
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 150">
        <image width="100" height="150" xlink:href="cover.png"/>
      </svg>
    </div>
  </body>
</html>
""",
            "ch1.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>ch1</title></head>
  <body>
    <h1>前言</h1>
    <p>我们认识者并不认识我们自己，这是有充分理由的。</p>
  </body>
</html>
""",
            "cover.png": cover_bytes,
        },
    )

    out_dir = tmp_path / "extracted"
    book_raw = extract_epub(epub_path, out_dir)

    assert (out_dir / "book_raw.json").is_file()
    assert len(book_raw["chapters"]) == 1
    assert book_raw["chapters"][0]["id"] == "ch001"
    assert book_raw["chapters"][0]["title"] == "前言"
    assert book_raw["coverFile"] == "cover.png"
    assert (out_dir / "cover.png").is_file()
    assert (out_dir / "cover.png").read_bytes() == cover_bytes


def test_strips_noteref_numbers_into_anchored_source_notes_and_preserves_bold(
    tmp_path: Path,
) -> None:
    epub_path = _write_synthetic_epub(
        tmp_path / "noteref.epub",
        {
            "META-INF/container.xml": """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
""",
            "OEBPS/content.opf": """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>脚注与加粗测试</dc:title>
    <dc:language>zh</dc:language>
    <dc:identifier id="uid">urn:uuid:test-noteref-002</dc:identifier>
  </metadata>
  <manifest>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>
""",
            "OEBPS/text/ch1.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>第一章</title></head>
  <body>
    <h1>第一章</h1>
    <p>主人<strong>有赐名</strong>的权利<a epub:type="noteref" href="#fn1">1</a>，如此而已。</p>
    <aside id="fn1" epub:type="footnote"><p>1 参见《曙光》第7页。 ↩</p></aside>
  </body>
</html>
""",
        },
    )

    out_dir = tmp_path / "out_noteref"
    book_raw = extract_epub(epub_path, out_dir)

    assert len(book_raw["chapters"]) == 1
    paragraphs = [b for b in book_raw["chapters"][0]["blocks"] if b["type"] == "paragraph"]
    assert len(paragraphs) == 1
    block = paragraphs[0]

    assert block["text"] == "主人有赐名的权利，如此而已。"
    assert "1" not in block["text"]
    assert block["styles"] == [{"start": 2, "end": 5, "bold": True}]
    assert block["sourceNotes"] == [
        {
            "noteId": "fn1",
            "marker": "1",
            "offset": 8,
            "text": "参见《曙光》第7页。",
        }
    ]

    roundtrip_block = ExtractedBlock.from_dict(block).to_dict()
    assert roundtrip_block == block

    sample_ann = AnnotationSpec(
        id="ann-1",
        blockId=block["id"],
        startOffset=0,
        endOffset=8,
        exactQuote=block["text"][:8],
        layer1Title="✨ 三秒人话",
        layer1="强者直接用自己的尺度给事物命名。",
        sourceNote=block["sourceNotes"][0]["text"],
    )
    assert AnnotationSpec.from_dict(sample_ann.to_dict()) == sample_ann


def test_extracts_bundled_public_domain_tao_te_ching_epub(tmp_path: Path) -> None:
    assert BUNDLED_TAO_TE_CHING_EPUB.is_file(), (
        f"Missing bundled public-domain EPUB at {BUNDLED_TAO_TE_CHING_EPUB}"
    )

    out_dir = tmp_path / "tao_raw"
    book_raw = extract_epub(BUNDLED_TAO_TE_CHING_EPUB, out_dir, max_sections_per_batch=9)

    saved_raw = json.loads((out_dir / "book_raw.json").read_text(encoding="utf-8"))
    assert saved_raw == book_raw
    assert book_raw["metadata"]["title"] == "道德经"
    assert book_raw["metadata"]["author"] == "老子"
    assert [ch["id"] for ch in book_raw["chapters"]] == ["ch001", "ch002"]
    assert [ch["title"] for ch in book_raw["chapters"]] == ["上篇 · 道经", "下篇 · 德经"]
    assert book_raw["coverFile"] == "cover.png"
    assert (out_dir / "cover.png").is_file()

    h2_headings = [
        b["text"]
        for ch in book_raw["chapters"]
        for b in ch["blocks"]
        if b["type"] == "heading" and b.get("level") == 2
    ]
    assert len(h2_headings) == 81
    assert h2_headings[0] == "1"
    assert h2_headings[-1] == "81"

    all_block_ids = [
        block["id"]
        for ch in book_raw["chapters"]
        for block in ch["blocks"]
    ]
    batch_files = sorted((out_dir / "batches").glob("batch_*.json"))
    assert len(batch_files) >= 9
    batch_block_ids: list[str] = []
    for bf in batch_files:
        batch = json.loads(bf.read_text(encoding="utf-8"))
        assert set(batch.keys()) >= {"batchId", "chapterId", "chapterTitle", "blocks"}
        batch_block_ids.extend(b["id"] for b in batch["blocks"])
    assert batch_block_ids == all_block_ids

    # Verify CLI entry point writes identical structure
    cli_out_dir = tmp_path / "cli_out"
    rc = extract_epub_cli(["--epub", str(BUNDLED_TAO_TE_CHING_EPUB), "--out", str(cli_out_dir)])
    assert rc == 0
    assert (cli_out_dir / "book_raw.json").is_file()
    assert (cli_out_dir / "cover.png").is_file()


def test_extracts_optional_external_epub_from_env(tmp_path: Path) -> None:
    env_epub = os.environ.get("RWM_TEST_EPUB", "").strip()
    if not env_epub:
        pytest.skip("Set RWM_TEST_EPUB to smoke-test an external local EPUB file.")

    epub_path = Path(env_epub)
    assert epub_path.is_file(), f"RWM_TEST_EPUB does not exist: {epub_path}"

    out_dir = tmp_path / "external_raw"
    book_raw = extract_epub(epub_path, out_dir)
    assert len(book_raw["chapters"]) >= 1
    assert (out_dir / "book_raw.json").is_file()
    assert sorted((out_dir / "batches").glob("batch_*.json"))


def test_resolves_cross_file_endnotes_and_preserves_sidebar_aside(
    tmp_path: Path,
) -> None:
    epub_path = _write_synthetic_epub(
        tmp_path / "cross_endnotes.epub",
        {
            "META-INF/container.xml": """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
""",
            "EPUB/content.opf": """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>跨文件尾注与侧栏测试</dc:title>
    <dc:language>zh</dc:language>
    <dc:identifier id="uid">urn:uuid:test-cross-notes</dc:identifier>
  </metadata>
  <manifest>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="notes" href="text/notes.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="notes"/>
  </spine>
</package>
""",
            "EPUB/text/ch1.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>正文</title></head>
  <body>
    <h1>第一章 正文</h1>
    <p>第一句正文<a epub:type="noteref" href="notes.xhtml#en1">1</a>，以及第二处引注<a epub:type="noteref" href="notes.xhtml#en2">2</a>，继续阅读。</p>
    <aside id="sidebar-box">
      <p>这是一段非脚注的侧栏补充说明。</p>
    </aside>
  </body>
</html>
""",
            "EPUB/text/notes.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>尾注</title></head>
  <body>
    <h1>全书尾注</h1>
    <section epub:type="endnotes">
      <aside id="en1" epub:type="rearnote">
        <p>1 跨文件尾注原文内容。 <a href="ch1.xhtml#ref1" role="doc-backlink">↩</a></p>
      </aside>
    </section>
    <aside id="en2">
      <p>2 无显式属性但被noteref指向的尾注。 ↩</p>
    </aside>
  </body>
</html>
""",
        },
    )

    out_dir = tmp_path / "out_cross"
    book_raw = extract_epub(epub_path, out_dir)

    assert len(book_raw["chapters"]) == 1
    paragraphs = [
        b for b in book_raw["chapters"][0]["blocks"] if b["type"] == "paragraph"
    ]
    assert [p["text"] for p in paragraphs] == [
        "第一句正文，以及第二处引注，继续阅读。",
        "这是一段非脚注的侧栏补充说明。",
    ]
    assert paragraphs[0]["sourceNotes"] == [
        {
            "noteId": "en1",
            "marker": "1",
            "offset": 5,
            "text": "跨文件尾注原文内容。",
        },
        {
            "noteId": "en2",
            "marker": "2",
            "offset": 13,
            "text": "无显式属性但被noteref指向的尾注。",
        },
    ]


def test_skips_epub3_nav_document_in_spine(tmp_path: Path) -> None:
    epub_path = _write_synthetic_epub(
        tmp_path / "epub3_nav_in_spine.epub",
        {
            "META-INF/container.xml": """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
""",
            "EPUB/content.opf": """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>EPUB3导航测试</dc:title>
    <dc:language>zh</dc:language>
    <dc:identifier id="uid">urn:uuid:test-nav-spine</dc:identifier>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="nav" linear="no"/>
    <itemref idref="ch1"/>
  </spine>
</package>
""",
            "EPUB/nav.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录导航</title></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>全书目录导航列表（超过二十个字符的目录页内容）</h1>
      <ol>
        <li>
          <a href="text/ch1.xhtml">第一编 总题</a>
          <ol>
            <li><a href="text/ch1.xhtml">导论：道德偏见的起源</a></li>
          </ol>
        </li>
      </ol>
    </nav>
  </body>
</html>
""",
            "EPUB/text/ch1.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>ch1</title></head>
  <body>
    <h1>导论</h1>
    <p>这里是真正的正文第一章第一段内容。</p>
  </body>
</html>
""",
        },
    )

    out_dir = tmp_path / "out_nav"
    book_raw = extract_epub(epub_path, out_dir)

    assert len(book_raw["chapters"]) == 1
    assert book_raw["chapters"][0]["id"] == "ch001"
    assert book_raw["chapters"][0]["title"] == "导论：道德偏见的起源"
    assert [b["text"] for b in book_raw["chapters"][0]["blocks"]] == [
        "导论",
        "这里是真正的正文第一章第一段内容。",
    ]


def test_splits_multi_paragraph_and_nested_list_items_into_separate_blocks(
    tmp_path: Path,
) -> None:
    epub_path = _write_synthetic_epub(
        tmp_path / "nested_lists.epub",
        {
            "META-INF/container.xml": """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
""",
            "content.opf": """<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>列表嵌套测试</dc:title>
    <dc:language>zh</dc:language>
    <dc:identifier id="uid">urn:uuid:test-lists</dc:identifier>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>
""",
            "ch1.xhtml": """<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>列表</title></head>
  <body>
    <h1>列表测试</h1>
    <ul>
      <li><p>列表第一段。</p><p>列表第二段。</p></li>
      <li>外层条目<ul><li>嵌套子条目一</li><li>嵌套子条目二</li></ul></li>
    </ul>
    <dl>
      <dt>术语</dt>
      <dd><p>释义第一段。</p><p>释义第二段。</p></dd>
    </dl>
  </body>
</html>
""",
        },
    )

    out_dir = tmp_path / "out_lists"
    book_raw = extract_epub(epub_path, out_dir)

    paragraphs = [
        b["text"]
        for b in book_raw["chapters"][0]["blocks"]
        if b["type"] == "paragraph"
    ]
    assert paragraphs == [
        "列表第一段。",
        "列表第二段。",
        "外层条目",
        "嵌套子条目一",
        "嵌套子条目二",
        "术语",
        "释义第一段。",
        "释义第二段。",
    ]
