from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path
from typing import Any

import pytest

from tools.build_rwm import STANDALONE_SOURCE_NOTE_TITLE, _is_numbered_h2_heading, validate_and_build_rwm

REPO_ROOT = Path(__file__).resolve().parents[2]
BOOK_DIR = REPO_ROOT / "books" / "genealogy-of-morals"
RAW_BOOK_PATH = BOOK_DIR / "raw" / "book_raw.json"
RWM_PATH = BOOK_DIR / "genealogy-of-morals.rwm"

if not RWM_PATH.is_file() or not RAW_BOOK_PATH.is_file():
    pytest.skip(
        "Local personal book books/genealogy-of-morals/ is excluded from public OSS repo.",
        allow_module_level=True,
    )


def _load_rwm_package() -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, Any]]:
    assert RWM_PATH.is_file(), f"Expected built RWM package at {RWM_PATH}"
    with zipfile.ZipFile(RWM_PATH, "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names, "manifest.json missing from .rwm archive"
        assert "guidebook.json" in names, "guidebook.json missing from .rwm archive"

        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        guidebook = json.loads(zf.read("guidebook.json").decode("utf-8"))
        chapters: dict[str, dict[str, Any]] = {}
        for ch_meta in manifest["chapters"]:
            cid = ch_meta["id"]
            arcname = f"chapters/{cid}.json"
            assert arcname in names, f"{arcname} missing from .rwm archive"
            chapters[cid] = json.loads(zf.read(arcname).decode("utf-8"))
    return manifest, chapters, guidebook


def _split_ch006_sections(ch006: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Group ch006 blocks into 'epigraph' (before h2 '1') and numbered sections '1'..'28'."""
    sections: dict[str, list[dict[str, Any]]] = {"epigraph": []}
    current_sec = "epigraph"
    for blk in ch006["blocks"]:
        if blk.get("type") == "heading" and blk.get("level") == 2:
            current_sec = blk["text"].strip()
            sections.setdefault(current_sec, [])
        sections[current_sec].append(blk)
    return sections


def test_all_six_chapters_and_100_percent_lossless_text() -> None:
    raw_book = json.loads(RAW_BOOK_PATH.read_text(encoding="utf-8"))
    manifest, chapters, _ = _load_rwm_package()

    expected_ids = ["ch001", "ch002", "ch003", "ch004", "ch005", "ch006"]
    actual_ids = [c["id"] for c in manifest["chapters"]]
    assert actual_ids == expected_ids

    raw_texts = [
        str(blk.get("text", ""))
        for ch in raw_book["chapters"]
        for blk in ch["blocks"]
    ]
    rwm_texts = [
        str(blk.get("text", ""))
        for cid in expected_ids
        for blk in chapters[cid]["blocks"]
    ]
    assert rwm_texts == raw_texts
    assert "".join(rwm_texts) == "".join(raw_texts)


def test_every_numbered_h2_has_non_empty_roadsign() -> None:
    _, chapters, _ = _load_rwm_package()
    expected_h2_counts = {
        "ch003": 8,
        "ch004": 18,  # 1..17 + 附注
        "ch005": 25,
        "ch006": 28,
    }
    for cid, expected_count in expected_h2_counts.items():
        numbered_h2s = [
            blk
            for blk in chapters[cid]["blocks"]
            if blk.get("type") == "heading"
            and blk.get("level") == 2
            and _is_numbered_h2_heading(blk.get("text", ""))
        ]
        assert len(numbered_h2s) == expected_count, (
            f"{cid}: expected {expected_count} numbered h2 blocks, got {len(numbered_h2s)}"
        )
        for blk in numbered_h2s:
            roadsign = (blk.get("roadsign") or "").strip()
            assert roadsign, f"Missing roadsign on {cid} block {blk['id']} ({blk['text']!r})"
            assert len(roadsign) <= 45, (
                f"Roadsign exceeds 45 chars ({len(roadsign)}) on {cid} block {blk['id']}: {roadsign!r}"
            )


def test_annotation_density_no_back_half_decay_and_layer2_ratio() -> None:
    _, chapters, _ = _load_rwm_package()

    anns_by_chapter: dict[str, list[dict[str, Any]]] = {}
    all_anns: list[dict[str, Any]] = []
    for cid, ch in chapters.items():
        ch_anns = [
            ann
            for blk in ch["blocks"]
            for ann in (blk.get("annotations") or [])
        ]
        anns_by_chapter[cid] = ch_anns
        all_anns.extend(ch_anns)

    assert len(anns_by_chapter["ch004"]) >= 50
    assert len(anns_by_chapter["ch005"]) >= 60

    ch006_sections = _split_ch006_sections(chapters["ch006"])
    sec_1_to_14_anns = [
        ann
        for sec_num in range(1, 15)
        for blk in ch006_sections.get(str(sec_num), [])
        for ann in (blk.get("annotations") or [])
    ]
    sec_15_to_28_anns = [
        ann
        for sec_num in range(15, 29)
        for blk in ch006_sections.get(str(sec_num), [])
        for ann in (blk.get("annotations") or [])
    ]
    assert len(sec_1_to_14_anns) >= 50, (
        f"ch006 §1–§14 expected >= 50 annotations, got {len(sec_1_to_14_anns)}"
    )
    assert len(sec_15_to_28_anns) >= 50, (
        f"ch006 §15–§28 expected >= 50 annotations, got {len(sec_15_to_28_anns)}"
    )

    assert len(all_anns) >= 220, f"Expected >= 220 total annotations, got {len(all_anns)}"
    with_layer2 = [ann for ann in all_anns if (ann.get("layer2") or "").strip()]
    layer2_ratio = len(with_layer2) / len(all_anns)
    assert layer2_ratio >= 0.40, (
        f"Expected >= 40% annotations with layer2, got {layer2_ratio:.1%}"
    )


def test_all_six_original_epub_footnotes_preserved() -> None:
    raw_book = json.loads(RAW_BOOK_PATH.read_text(encoding="utf-8"))
    _, chapters, _ = _load_rwm_package()

    raw_notes_by_chapter: dict[str, list[tuple[str, str]]] = {}
    for ch in raw_book["chapters"]:
        cid = ch["id"]
        for blk in ch["blocks"]:
            for note in blk.get("sourceNotes") or []:
                note_text = str(note.get("text", "")).strip()
                if note_text:
                    raw_notes_by_chapter.setdefault(cid, []).append((blk["id"], note_text))

    assert len(raw_notes_by_chapter.get("ch005", [])) == 2
    assert len(raw_notes_by_chapter.get("ch006", [])) == 4
    total_raw_notes = sum(len(v) for v in raw_notes_by_chapter.values())
    assert total_raw_notes == 6

    for cid, note_entries in raw_notes_by_chapter.items():
        blocks_by_id = {blk["id"]: blk for blk in chapters[cid]["blocks"]}
        for bid, note_text in note_entries:
            anns = blocks_by_id[bid].get("annotations") or []
            preserved = any(
                (ann.get("sourceNote") and note_text in ann["sourceNote"])
                or (
                    ann.get("layer1Title") == STANDALONE_SOURCE_NOTE_TITLE
                    and note_text in (ann.get("layer1") or "")
                )
                for ann in anns
            )
            assert preserved, f"Footnote {note_text!r} missing on {cid}/{bid}"


def test_recaps_and_guidebook_completeness() -> None:
    manifest, chapters, guidebook = _load_rwm_package()
    manifest_by_id = {c["id"]: c for c in manifest["chapters"]}

    for cid in ("ch003", "ch004", "ch005", "ch006"):
        assert manifest_by_id[cid]["hasRecap"] is True, f"{cid} hasRecap should be True"
        recap = chapters[cid].get("recap")
        assert isinstance(recap, dict), f"{cid} missing recap object"
        assert (recap.get("title") or "").strip()
        assert (recap.get("intro") or "").strip()
        steps = recap.get("steps") or []
        assert isinstance(steps, list) and len(steps) >= 3

    guidebook_items = [
        item
        for sec in guidebook.get("sections", [])
        for item in sec.get("items", [])
    ]
    assert len(guidebook_items) >= 10, (
        f"Expected >= 10 guidebook entries, got {len(guidebook_items)}"
    )


def test_no_raw_markdown_or_foreign_sentence_dumps_in_commentary() -> None:
    _, chapters, _ = _load_rwm_package()

    raw_markdown_re = re.compile(r"(\*\*|`|\*[^*\n]+\*)")
    # Matches 3+ space/apostrophe-separated Latin/Greek words (clauses/sentences),
    # while allowing Title-Case person names like 'Henry Thomas Buckle'.
    foreign_clause_re = re.compile(
        r"[A-Za-z\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF]+"
        r"(?:[\s'\-]+[A-Za-z\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF]+){2,}"
    )
    title_case_name_re = re.compile(
        r"^[A-Z\u00C0-\u00DE][a-z\u00DF-\u024F]+(?:\s+[A-Z\u00C0-\u00DE][a-z\u00DF-\u024F]+)+$"
    )
    two_word_foreign_re = re.compile(
        r"[A-Za-z\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF]+"
        r"[\s']+[,;:]?\s*[A-Za-z\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF]+"
    )

    for cid, ch in chapters.items():
        for blk in ch["blocks"]:
            roadsign = blk.get("roadsign") or ""
            assert not raw_markdown_re.search(roadsign) and "*" not in roadsign and "`" not in roadsign, (
                f"Raw Markdown marker in {cid}/{blk['id']} roadsign: {roadsign!r}"
            )
            for ann in blk.get("annotations") or []:
                aid = ann["id"]
                for field in ("layer1Title", "layer1", "layer2Label", "layer2"):
                    val = ann.get(field) or ""
                    assert (
                        not raw_markdown_re.search(val)
                        and "*" not in val
                        and "`" not in val
                    ), f"Raw Markdown marker in {cid}/{aid}.{field}: {val!r}"

                layer1 = ann.get("layer1") or ""
                for match in foreign_clause_re.findall(layer1):
                    assert title_case_name_re.match(match), (
                        f"Multi-word foreign clause in {cid}/{aid}.layer1: {match!r}"
                    )
                if cid == "ch006":
                    assert not two_word_foreign_re.search(layer1), (
                        f"Multi-word foreign phrase in ch006/{aid}.layer1: "
                        f"{two_word_foreign_re.findall(layer1)!r}"
                    )


def test_deliverable_and_preloaded_rwm_are_byte_identical_to_canonical(tmp_path: Path) -> None:
    deliverable_rwm = REPO_ROOT / "deliverables" / "论道德的谱系-带读版.rwm"

    assert RWM_PATH.is_file(), f"Missing canonical .rwm at {RWM_PATH}"

    canonical_bytes = RWM_PATH.read_bytes()
    rebuilt = tmp_path / "rebuilt.rwm"
    validate_and_build_rwm(BOOK_DIR / "raw", BOOK_DIR / "annotations", rebuilt)
    with zipfile.ZipFile(rebuilt) as fresh, zipfile.ZipFile(RWM_PATH) as shipped:
        # The compressed bytes can differ across Python/zlib builds.
        assert fresh.namelist() == shipped.namelist()
        for entry in fresh.namelist():
            assert fresh.read(entry) == shipped.read(entry), f"Stale bundled book: {entry}"
    if deliverable_rwm.is_file():
        assert deliverable_rwm.read_bytes() == canonical_bytes, (
            "deliverables/论道德的谱系-带读版.rwm differs from canonical books/genealogy-of-morals/genealogy-of-morals.rwm"
        )
