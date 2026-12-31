from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path
from typing import Any

import pytest

from tools.build_rwm import _is_numbered_h2_heading, validate_and_build_rwm

REPO_ROOT = Path(__file__).resolve().parents[2]
PRELOADED_DIR = REPO_ROOT / "app" / "public" / "preloaded"

CLASSIC_SPECS = [
    {
        "slug": "xiaoyaoyou",
        "expected_title_substr": "逍遥游",
        "min_h2": 5,
        "min_annotations": 16,
        "min_guidebook_items": 8,
    },
    {
        "slug": "renjian-cihua",
        "expected_title_substr": "人间词话",
        "min_h2": 16,
        "min_annotations": 20,
        "min_guidebook_items": 9,
    },
]


def _load_rwm(rwm_path: Path) -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, Any]]:
    assert rwm_path.is_file(), f"Missing public-domain RWM at {rwm_path}"
    with zipfile.ZipFile(rwm_path, "r") as zf:
        names = set(zf.namelist())
        assert {"manifest.json", "guidebook.json", "cover.png"} <= names
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        guidebook = json.loads(zf.read("guidebook.json").decode("utf-8"))
        chapters = {
            c["id"]: json.loads(zf.read(f"chapters/{c['id']}.json").decode("utf-8"))
            for c in manifest["chapters"]
        }
    return manifest, chapters, guidebook


@pytest.mark.parametrize("spec", CLASSIC_SPECS, ids=[s["slug"] for s in CLASSIC_SPECS])
def test_classic_lossless_and_roadsigns(spec: dict[str, Any]) -> None:
    book_dir = REPO_ROOT / "books" / spec["slug"]
    raw_path = book_dir / "raw" / "book_raw.json"
    rwm_path = book_dir / f"{spec['slug']}.rwm"

    assert raw_path.is_file(), f"Missing raw book JSON at {raw_path}"
    raw_book = json.loads(raw_path.read_text(encoding="utf-8"))
    manifest, chapters, _ = _load_rwm(rwm_path)

    assert spec["expected_title_substr"] in manifest["title"]
    chapter_ids = [c["id"] for c in manifest["chapters"]]
    assert chapter_ids == [c["id"] for c in raw_book["chapters"]]

    raw_texts = [str(b.get("text", "")) for ch in raw_book["chapters"] for b in ch["blocks"]]
    rwm_texts = [str(b.get("text", "")) for cid in chapter_ids for b in chapters[cid]["blocks"]]
    assert rwm_texts == raw_texts

    h2s = [
        b
        for cid in chapter_ids
        for b in chapters[cid]["blocks"]
        if b.get("type") == "heading"
        and b.get("level") == 2
        and _is_numbered_h2_heading(b.get("text", ""))
    ]
    assert len(h2s) >= spec["min_h2"]
    for blk in h2s:
        roadsign = (blk.get("roadsign") or "").strip()
        assert roadsign and len(roadsign) <= 45


@pytest.mark.parametrize("spec", CLASSIC_SPECS, ids=[s["slug"] for s in CLASSIC_SPECS])
def test_classic_commentary_quality_recaps_and_guidebook(spec: dict[str, Any]) -> None:
    book_dir = REPO_ROOT / "books" / spec["slug"]
    rwm_path = book_dir / f"{spec['slug']}.rwm"
    manifest, chapters, guidebook = _load_rwm(rwm_path)
    chapter_ids = [c["id"] for c in manifest["chapters"]]

    all_anns = [
        ann
        for cid in chapter_ids
        for blk in chapters[cid]["blocks"]
        for ann in (blk.get("annotations") or [])
    ]
    assert len(all_anns) >= spec["min_annotations"]

    layer2_ratio = sum(1 for a in all_anns if (a.get("layer2") or "").strip()) / len(all_anns)
    assert layer2_ratio >= 0.50

    raw_md = re.compile(r"\*\*|\*[^*\n]+\*|`")
    for ann in all_anns:
        for field in ("layer1Title", "layer1", "layer2Label", "layer2"):
            val = ann.get(field) or ""
            assert not raw_md.search(val) and "*" not in val and "`" not in val

    manifest_by_id = {c["id"]: c for c in manifest["chapters"]}
    for cid in chapter_ids:
        assert manifest_by_id[cid]["hasRecap"] is True
        recap = chapters[cid].get("recap")
        assert isinstance(recap, dict) and len(recap.get("steps") or []) >= 3

    items = [item for sec in guidebook.get("sections", []) for item in sec.get("items", [])]
    assert len(items) >= spec["min_guidebook_items"]


@pytest.mark.parametrize("spec", CLASSIC_SPECS, ids=[s["slug"] for s in CLASSIC_SPECS])
def test_classic_preloaded_matches_canonical_rebuild(spec: dict[str, Any], tmp_path: Path) -> None:
    book_dir = REPO_ROOT / "books" / spec["slug"]
    rwm_path = book_dir / f"{spec['slug']}.rwm"
    preloaded_path = PRELOADED_DIR / f"{spec['slug']}.rwm"

    assert preloaded_path.is_file(), f"Missing preloaded RWM at {preloaded_path}"
    rebuilt = tmp_path / f"{spec['slug']}-rebuilt.rwm"
    validate_and_build_rwm(book_dir / "raw", book_dir / "annotations", rebuilt)

    with zipfile.ZipFile(rebuilt) as fresh, zipfile.ZipFile(rwm_path) as shipped:
        assert fresh.namelist() == shipped.namelist()
        for entry in fresh.namelist():
            assert fresh.read(entry) == shipped.read(entry)
    assert preloaded_path.read_bytes() == rwm_path.read_bytes()
