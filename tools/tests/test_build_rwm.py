from __future__ import annotations

import json
import zipfile
from pathlib import Path
from typing import Any

import pytest

from tools.build_rwm import ValidationError, main as build_rwm_cli, validate_and_build_rwm


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _make_base_raw_dir(
    tmp_path: Path,
    blocks: list[dict[str, Any]],
    *,
    cover_file: str | None = None,
    assets: list[str] | None = None,
    chapter_title: str = "第一章 “善与恶”、“好与坏”",
) -> Path:
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    char_count = sum(len(b.get("text", "")) for b in blocks)
    book_raw = {
        "bookId": "rwm-testbook0001",
        "metadata": {
            "title": "论道德的谱系",
            "subtitle": "一篇论战檄文",
            "author": "弗里德里希·尼采",
            "translator": "周红",
            "publisher": "商务印书馆",
            "language": "zh",
            "identifier": "urn:uuid:test-rwm-001",
            "date": "1887",
        },
        "coverFile": cover_file,
        "assets": assets or [],
        "chapters": [
            {
                "id": "ch001",
                "title": chapter_title,
                "order": 1,
                "sourceHref": "text/ch001.xhtml",
                "charCount": char_count,
                "blocks": blocks,
            }
        ],
        "batches": ["batches/batch_01.json"],
    }
    _write_json(raw_dir / "book_raw.json", book_raw)
    return raw_dir


def test_validates_offsets_and_auto_resolves_unique_quote_drift(tmp_path: Path) -> None:
    para_text = "我们认识者并不认识我们自己；对于认识者而言，每个人离自己都是最远的。"
    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=[
            {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "前言"},
            {"type": "paragraph", "id": "ch001-b0002", "text": para_text},
        ],
    )

    quote_drifted = "我们认识者并不认识我们自己；"
    quote_omitted = "每个人离自己都是最远的。"

    # 1. Unique quotes with drifted startOffset (+3 off) and omitted startOffset (-1) auto-resolve
    ann_dir_ok = tmp_path / "ann_ok"
    _write_json(
        ann_dir_ok / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": {},
            "annotations": [
                {
                    "id": "ann_01",
                    "blockId": "ch001-b0002",
                    "startOffset": 3,  # Drifted from actual 0
                    "endOffset": 17,
                    "exactQuote": quote_drifted,
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "整天研究万物的学者，反而最看不清自己。",
                },
                {
                    "id": "ann_02",
                    "blockId": "ch001-b0002",
                    "startOffset": -1,  # Omitted offset
                    "endOffset": -1,
                    "exactQuote": quote_omitted,
                    "layer1Title": "💡 一句话点破",
                    "layer1": "越往外看的人，灯下越黑。",
                },
            ],
        },
    )

    out_ok = tmp_path / "ok.rwm"
    validate_and_build_rwm(raw_dir, ann_dir_ok, out_ok)

    with zipfile.ZipFile(out_ok, "r") as zf:
        ch_data = json.loads(zf.read("chapters/ch001.json").decode("utf-8"))
    built_anns = ch_data["blocks"][1]["annotations"]
    assert len(built_anns) == 2

    expected_start_1 = para_text.index(quote_drifted)
    assert built_anns[0]["startOffset"] == expected_start_1
    assert built_anns[0]["endOffset"] == expected_start_1 + len(quote_drifted)
    assert (
        para_text[built_anns[0]["startOffset"] : built_anns[0]["endOffset"]]
        == quote_drifted
    )

    expected_start_2 = para_text.index(quote_omitted)
    assert built_anns[1]["startOffset"] == expected_start_2
    assert built_anns[1]["endOffset"] == expected_start_2 + len(quote_omitted)
    assert (
        para_text[built_anns[1]["startOffset"] : built_anns[1]["endOffset"]]
        == quote_omitted
    )

    # 2. Ambiguous repeated quote with wrong startOffset must raise ValidationError
    ann_dir_ambiguous = tmp_path / "ann_ambiguous"
    _write_json(
        ann_dir_ambiguous / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "annotations": [
                {
                    "id": "ann_dup",
                    "blockId": "ch001-b0002",
                    "startOffset": 5,  # Matches neither occurrence of "认识者" (at 2 and 16)
                    "endOffset": 8,
                    "exactQuote": "认识者",
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "指哲学家与学者。",
                }
            ],
        },
    )
    with pytest.raises(ValidationError):
        validate_and_build_rwm(raw_dir, ann_dir_ambiguous, tmp_path / "ambiguous.rwm")

    # 3. Non-existent exactQuote must raise ValidationError
    ann_dir_missing = tmp_path / "ann_missing"
    _write_json(
        ann_dir_missing / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "annotations": [
                {
                    "id": "ann_missing",
                    "blockId": "ch001-b0002",
                    "startOffset": 0,
                    "endOffset": 6,
                    "exactQuote": "原文根本没有这句话",
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "不该通过校验。",
                }
            ],
        },
    )
    with pytest.raises(ValidationError):
        validate_and_build_rwm(raw_dir, ann_dir_missing, tmp_path / "missing.rwm")


def test_rejects_overlapping_annotations_in_same_paragraph(tmp_path: Path) -> None:
    para_text = "主人有赐名的权利，甚至可以说，语言的起源本身就是统治者权力的表达。"
    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=[
            {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "第一章"},
            {"type": "paragraph", "id": "ch001-b0002", "text": para_text},
        ],
    )

    quote_a = "主人有赐名的权利，甚至可以说，"
    quote_b = "甚至可以说，语言的起源本身就是统治者权力的表达。"

    ann_dir = tmp_path / "ann_overlap"
    _write_json(
        ann_dir / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "annotations": [
                {
                    "id": "ann_a",
                    "blockId": "ch001-b0002",
                    "startOffset": para_text.index(quote_a),
                    "endOffset": para_text.index(quote_a) + len(quote_a),
                    "exactQuote": quote_a,
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "第一条重叠夹笺。",
                },
                {
                    "id": "ann_b",
                    "blockId": "ch001-b0002",
                    "startOffset": para_text.index(quote_b),
                    "endOffset": para_text.index(quote_b) + len(quote_b),
                    "exactQuote": quote_b,
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "第二条重叠夹笺。",
                },
            ],
        },
    )

    with pytest.raises(ValidationError):
        validate_and_build_rwm(raw_dir, ann_dir, tmp_path / "overlap.rwm")


def test_auto_preserves_all_original_source_notes(tmp_path: Path) -> None:
    # Block 1: two sourceNotes — one inside companion annotation, one within 2 chars after endOffset
    p1_text = "我称为“道德习俗”的非凡劳动，这是人在漫长历史中的自我驯化。而斯宾诺莎在书里也提过类似想象。”随后人们便遗忘了。"
    # Note 1 offset right after “道德习俗” (inside companion annotation 1)
    n1_offset = p1_text.index("的非凡劳动")
    # Companion annotation 2 covers "而斯宾诺莎在书里也提过类似想象" (without trailing 。”), note 2 is after 。” (+2 chars)
    c2_quote = "而斯宾诺莎在书里也提过类似想象"
    c2_start = p1_text.index(c2_quote)
    c2_end = c2_start + len(c2_quote)
    n2_offset = c2_end + 2  # right after 。” (within 3 chars of endOffset)

    # Block 2: unannotated sentence has a sourceNote -> must synthesize standalone "📖 原书原注"
    p2_sent1 = "前半句已有普通的阅读背景铺垫。"
    p2_sent2 = "而且皮格马利翁也并非是一个没有美学感受的人。"
    p2_sent3 = "后半句继续推演审美的无功利性。"
    p2_text = p2_sent1 + p2_sent2 + p2_sent3
    n3_offset = len(p2_sent1) + p2_sent2.index("也并非")

    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=[
            {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "第二章"},
            {
                "type": "paragraph",
                "id": "ch001-b0002",
                "text": p1_text,
                "sourceNotes": [
                    {
                        "noteId": "fn1",
                        "marker": "1",
                        "offset": n1_offset,
                        "text": "参见《曙光》第7、13、16页。",
                    },
                    {
                        "noteId": "fn2",
                        "marker": "2",
                        "offset": n2_offset,
                        "text": "《伦理学》第Ⅲ卷命题18附释。",
                    },
                ],
            },
            {
                "type": "paragraph",
                "id": "ch001-b0003",
                "text": p2_text,
                "sourceNotes": [
                    {
                        "noteId": "fn3",
                        "marker": "3",
                        "offset": n3_offset,
                        "text": "皮格马利翁：古希腊神话中爱上自己雕像的塞浦路斯国王。——译注",
                    }
                ],
            },
        ],
    )

    c1_quote = "我称为“道德习俗”的非凡劳动，这是人在漫长历史中的自我驯化。"
    ann_dir = tmp_path / "ann_notes"
    _write_json(
        ann_dir / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "annotations": [
                {
                    "id": "ann_p1_1",
                    "blockId": "ch001-b0002",
                    "startOffset": 0,
                    "endOffset": len(c1_quote),
                    "exactQuote": c1_quote,
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "人类靠残酷规矩把自己训成了守信动物。",
                },
                {
                    "id": "ann_p1_2",
                    "blockId": "ch001-b0002",
                    "startOffset": c2_start,
                    "endOffset": c2_end,
                    "exactQuote": c2_quote,
                    "layer1Title": "💡 一句话点破",
                    "layer1": "连理性哲学家也看透了惩罚只让人记住疼。",
                },
                {
                    "id": "ann_p2_1",
                    "blockId": "ch001-b0003",
                    "startOffset": 0,
                    "endOffset": len(p2_sent1),
                    "exactQuote": p2_sent1,
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "只覆盖第一句，第二句留给自动合成原书原注。",
                },
            ],
        },
    )

    out_rwm = tmp_path / "notes.rwm"
    validate_and_build_rwm(raw_dir, ann_dir, out_rwm)

    with zipfile.ZipFile(out_rwm, "r") as zf:
        ch_data = json.loads(zf.read("chapters/ch001.json").decode("utf-8"))

    b1 = ch_data["blocks"][1]
    b2 = ch_data["blocks"][2]

    # Zero [1][2] markers leaked into text, and raw sourceNotes field stripped from output schema
    assert b1["text"] == p1_text
    assert b2["text"] == p2_text
    assert "[1]" not in b1["text"] and "[2]" not in b1["text"]
    assert "[3]" not in b2["text"]
    assert "sourceNotes" not in b1
    assert "sourceNotes" not in b2

    # Block 1: both sourceNotes attached to their companion annotations
    assert len(b1["annotations"]) == 2
    assert b1["annotations"][0]["sourceNote"] == "参见《曙光》第7、13、16页。"
    assert b1["annotations"][1]["sourceNote"] == "《伦理学》第Ⅲ卷命题18附释。"

    # Block 2: companion annotation on sentence 1 + synthesized standalone annotation on sentence 2
    assert len(b2["annotations"]) == 2
    synth_ann = b2["annotations"][1]
    assert synth_ann["layer1Title"] == "📖 原书原注"
    assert synth_ann["layer1"] == "皮格马利翁：古希腊神话中爱上自己雕像的塞浦路斯国王。——译注"
    assert synth_ann["exactQuote"] == p2_sent2
    assert b2["text"][synth_ann["startOffset"] : synth_ann["endOffset"]] == p2_sent2


def test_packages_valid_rwm_zip_structure(tmp_path: Path) -> None:
    blocks = [
        {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "第一章 “善与恶”、“好与坏”"},
        {"type": "epigraph", "id": "ch001-b0002", "text": "无忧无虑、强悍嘲讽——智慧就希望我们如此。"},
        {"type": "heading", "id": "ch001-b0003", "level": 2, "text": "1"},
        {
            "type": "paragraph",
            "id": "ch001-b0004",
            "text": "这些英国心理学家们，他们自己究竟想要什么？",
            "styles": [{"start": 2, "end": 8, "bold": True}],
        },
        {
            "type": "image",
            "id": "ch001-b0005",
            "text": "手稿插图",
            "src": "assets/fig1.png",
            "caption": "手稿插图",
        },
    ]
    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=blocks,
        cover_file="cover.png",
        assets=["assets/fig1.png"],
    )
    (raw_dir / "cover.png").write_bytes(b"\x89PNG\r\n\x1a\ncover-bytes")
    (raw_dir / "assets").mkdir(parents=True, exist_ok=True)
    (raw_dir / "assets" / "fig1.png").write_bytes(b"\x89PNG\r\n\x1a\nfig1-bytes")

    ann_dir = tmp_path / "annotations"
    _write_json(
        ann_dir / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": {
                "ch001-b0003": "先把英国道德心理学家请上台，看看他们怎么把人性讲小了。"
            },
            "annotations": [
                {
                    "id": "ann_ch001_01",
                    "blockId": "ch001-b0004",
                    "startOffset": 0,
                    "endOffset": 21,
                    "exactQuote": "这些英国心理学家们，他们自己究竟想要什么？",
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "尼采一上来先拿保罗·雷和英国经验派开刀。",
                    "layer2Label": "展开幕后八卦",
                    "layer2": "保罗·雷曾是尼采好友，写了《道德情感的起源》。",
                }
            ],
        },
    )
    _write_json(
        ann_dir / "guidebook.json",
        {
            "title": "人物与黑话小手账",
            "sections": [
                {
                    "id": "targets",
                    "title": "尼采在怼谁",
                    "items": [
                        {
                            "term": "英国心理学家",
                            "tag": "交锋靶子",
                            "summary": "试图用习惯和功利解释道德起源的学者。",
                            "detail": "代表人物包括休谟、斯宾塞以及受其影响的保罗·雷。",
                        }
                    ],
                }
            ],
        },
    )
    _write_json(
        ann_dir / "recaps.json",
        {
            "ch001": {
                "title": "第一章中场茶歇",
                "intro": "这一章拆穿了“好人=利他”的现代错觉。",
                "steps": [
                    "贵族先把自己定义为“好”，把软弱平庸顺手叫作“坏”。",
                    "弱者靠怨恨翻盘，发明了“善与恶”的道德审判。",
                ],
                "nextHook": "下一章去看“良心谴责”和“负罪感”是怎么造出来的。",
            }
        },
    )

    out_rwm = tmp_path / "dist" / "nietzsche.rwm"
    rc = build_rwm_cli(
        [
            "--raw",
            str(raw_dir),
            "--annotations",
            str(ann_dir),
            "--out",
            str(out_rwm),
        ]
    )
    assert rc == 0
    assert out_rwm.is_file()

    raw_book = json.loads((raw_dir / "book_raw.json").read_text(encoding="utf-8"))

    with zipfile.ZipFile(out_rwm, "r") as zf:
        names = set(zf.namelist())
        assert {
            "manifest.json",
            "cover.png",
            "assets/fig1.png",
            "guidebook.json",
            "chapters/ch001.json",
        } <= names

        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        assert manifest["schemaVersion"] == "1.0"
        assert manifest["bookId"] == "rwm-testbook0001"
        assert manifest["title"] == "论道德的谱系"
        assert manifest["subtitle"] == "一篇论战檄文"
        assert manifest["author"] == "弗里德里希·尼采"
        assert manifest["translator"] == "周红"
        assert manifest["publisher"] == "商务印书馆"
        assert manifest["language"] == "zh"
        assert manifest["coverFile"] == "cover.png"
        assert manifest["guidebookTitle"] == "人物与黑话小手账"
        assert manifest["chapters"] == [
            {
                "id": "ch001",
                "title": "第一章 “善与恶”、“好与坏”",
                "order": 1,
                "wordCount": raw_book["chapters"][0]["charCount"],
                "hasRecap": True,
            }
        ]

        guidebook = json.loads(zf.read("guidebook.json").decode("utf-8"))
        assert guidebook["sections"][0]["id"] == "targets"

        ch001 = json.loads(zf.read("chapters/ch001.json").decode("utf-8"))
        assert ch001["id"] == "ch001"
        assert ch001["blocks"][2]["roadsign"] == "先把英国道德心理学家请上台，看看他们怎么把人性讲小了。"
        assert ch001["recap"]["title"] == "第一章中场茶歇"
        assert zf.read("cover.png") == b"\x89PNG\r\n\x1a\ncover-bytes"
        assert zf.read("assets/fig1.png") == b"\x89PNG\r\n\x1a\nfig1-bytes"

    raw_concat = "\n".join(
        b["text"] for ch in raw_book["chapters"] for b in ch["blocks"]
    )
    built_concat = "\n".join(b["text"] for b in ch001["blocks"])
    assert built_concat == raw_concat

    # Building again with list-form roadsigns yields byte-identical deterministic .rwm archive
    out_rwm_second = tmp_path / "dist" / "nietzsche_second.rwm"
    _write_json(
        ann_dir / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": [
                {
                    "blockId": "ch001-b0003",
                    "roadsign": "先把英国道德心理学家请上台，看看他们怎么把人性讲小了。",
                }
            ],
            "annotations": [
                {
                    "id": "ann_ch001_01",
                    "blockId": "ch001-b0004",
                    "startOffset": 0,
                    "endOffset": 21,
                    "exactQuote": "这些英国心理学家们，他们自己究竟想要什么？",
                    "layer1Title": "✨ 三秒人话",
                    "layer1": "尼采一上来先拿保罗·雷和英国经验派开刀。",
                    "layer2Label": "展开幕后八卦",
                    "layer2": "保罗·雷曾是尼采好友，写了《道德情感的起源》。",
                }
            ],
        },
    )
    validate_and_build_rwm(raw_dir, ann_dir, out_rwm_second)
    assert out_rwm.read_bytes() == out_rwm_second.read_bytes()


def test_enforces_completeness_gate_unless_partial(tmp_path: Path) -> None:
    long_para = "这是一段用于验证三千字以上章节批注密度门槛与小节路标完整性门禁的测试正文。" * 90
    assert len(long_para) > 3000
    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=[
            {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "第一章"},
            {"type": "heading", "id": "ch001-b0002", "level": 2, "text": "1"},
            {"type": "paragraph", "id": "ch001-b0003", "text": long_para},
        ],
    )

    ann_incomplete = tmp_path / "ann_incomplete"
    _write_json(
        ann_incomplete / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": [],
            "annotations": [],
        },
    )

    # Strict mode rejects missing roadsign on numbered h2 and insufficient annotation density
    with pytest.raises(ValidationError):
        validate_and_build_rwm(
            raw_dir,
            ann_incomplete,
            tmp_path / "strict_fail.rwm",
            strict_completeness=True,
        )

    # Partial mode (--partial / strict_completeness=False) permits incomplete batches while preserving lossless text
    partial_out = tmp_path / "partial_ok.rwm"
    rc = build_rwm_cli(
        [
            "--raw",
            str(raw_dir),
            "--annotations",
            str(ann_incomplete),
            "--out",
            str(partial_out),
            "--partial",
        ]
    )
    assert rc == 0
    assert partial_out.is_file()


def test_null_roadsign_does_not_coerce_to_none_and_missing_annotations_dir_raises(
    tmp_path: Path,
) -> None:
    raw_dir = _make_base_raw_dir(
        tmp_path,
        blocks=[
            {"type": "heading", "id": "ch001-b0001", "level": 1, "text": "第一章"},
            {"type": "heading", "id": "ch001-b0002", "level": 2, "text": "1"},
            {"type": "paragraph", "id": "ch001-b0003", "text": "短段落正文。"},
        ],
    )

    # 1. Missing annotations directory must raise ValidationError even in partial mode
    missing_ann_dir = tmp_path / "does-not-exist"
    with pytest.raises(ValidationError, match="does not exist"):
        validate_and_build_rwm(
            raw_dir,
            missing_ann_dir,
            tmp_path / "missing_dir.rwm",
            strict_completeness=False,
        )

    # 2. JSON null roadsign values must be treated as empty (never coerced to literal "None")
    ann_null_map = tmp_path / "ann_null_map"
    _write_json(
        ann_null_map / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": {"ch001-b0002": None},
            "annotations": [],
        },
    )
    out_null_map = tmp_path / "null_map.rwm"
    validate_and_build_rwm(
        raw_dir, ann_null_map, out_null_map, strict_completeness=False
    )
    with zipfile.ZipFile(out_null_map, "r") as zf:
        ch_data = json.loads(zf.read("chapters/ch001.json").decode("utf-8"))
    assert "roadsign" not in ch_data["blocks"][1]

    ann_null_list = tmp_path / "ann_null_list"
    _write_json(
        ann_null_list / "batches" / "batch_01.json",
        {
            "batchId": "batch_01",
            "roadsigns": [{"blockId": "ch001-b0002", "roadsign": None}],
            "annotations": [],
        },
    )
    out_null_list = tmp_path / "null_list.rwm"
    validate_and_build_rwm(
        raw_dir, ann_null_list, out_null_list, strict_completeness=False
    )
    with zipfile.ZipFile(out_null_list, "r") as zf:
        ch_data_list = json.loads(zf.read("chapters/ch001.json").decode("utf-8"))
    assert "roadsign" not in ch_data_list["blocks"][1]



def test_short_source_note_is_not_absorbed_by_a_longer_note(tmp_path: Path) -> None:
    raw = _make_base_raw_dir(tmp_path, [{
        "type": "paragraph", "id": "p", "text": "一句原文。",
        "sourceNotes": [{"offset": 4, "text": "译者注"}, {"offset": 4, "text": "注"}],
    }])
    ann = tmp_path / "ann"
    _write_json(ann / "batch_01.json", {
        "annotations": [{
            "id": "a", "blockId": "p", "exactQuote": "一句原文。",
            "layer1Title": "说明", "layer1": "解读原文。",
        }],
    })
    out = tmp_path / "book.rwm"
    validate_and_build_rwm(raw, ann, out)
    with zipfile.ZipFile(out) as archive:
        block = json.loads(archive.read("chapters/ch001.json"))["blocks"][0]
    assert block["annotations"][0]["sourceNote"] == "译者注\n注"
