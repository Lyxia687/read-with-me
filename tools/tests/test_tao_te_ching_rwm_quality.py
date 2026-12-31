from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path
from typing import Any

from tools.build_rwm import _is_numbered_h2_heading, validate_and_build_rwm

REPO_ROOT = Path(__file__).resolve().parents[2]
BOOK_DIR = REPO_ROOT / "books" / "tao-te-ching"
RAW_BOOK_PATH = BOOK_DIR / "raw" / "book_raw.json"
RWM_PATH = BOOK_DIR / "tao-te-ching.rwm"
PRELOADED_RWM_PATH = REPO_ROOT / "app" / "public" / "preloaded" / "tao-te-ching.rwm"


def _load_rwm() -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, Any]]:
    assert RWM_PATH.is_file(), f"Missing public-domain sample RWM at {RWM_PATH}"
    with zipfile.ZipFile(RWM_PATH, "r") as zf:
        names = set(zf.namelist())
        assert {"manifest.json", "guidebook.json", "cover.png"} <= names
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        guidebook = json.loads(zf.read("guidebook.json").decode("utf-8"))
        chapters = {
            c["id"]: json.loads(zf.read(f"chapters/{c['id']}.json").decode("utf-8"))
            for c in manifest["chapters"]
        }
    return manifest, chapters, guidebook


def test_tao_te_ching_lossless_and_81_sections() -> None:
    raw_book = json.loads(RAW_BOOK_PATH.read_text(encoding="utf-8"))
    manifest, chapters, _ = _load_rwm()

    assert [c["id"] for c in manifest["chapters"]] == ["ch001", "ch002"]
    raw_texts = [str(b.get("text", "")) for ch in raw_book["chapters"] for b in ch["blocks"]]
    rwm_texts = [str(b.get("text", "")) for cid in ("ch001", "ch002") for b in chapters[cid]["blocks"]]
    assert rwm_texts == raw_texts

    h2s = [
        b
        for cid in ("ch001", "ch002")
        for b in chapters[cid]["blocks"]
        if b.get("type") == "heading" and b.get("level") == 2 and _is_numbered_h2_heading(b.get("text", ""))
    ]
    assert len(h2s) == 81
    for blk in h2s:
        roadsign = (blk.get("roadsign") or "").strip()
        assert roadsign and len(roadsign) <= 45


def test_tao_te_ching_commentary_density_cleanliness_and_recaps() -> None:
    manifest, chapters, guidebook = _load_rwm()
    all_anns = [
        ann
        for cid in ("ch001", "ch002")
        for blk in chapters[cid]["blocks"]
        for ann in (blk.get("annotations") or [])
    ]
    assert len(all_anns) >= 90
    layer2_ratio = sum(1 for a in all_anns if (a.get("layer2") or "").strip()) / len(all_anns)
    assert layer2_ratio >= 0.50

    raw_md = re.compile(r"\*\*|\*[^*\n]+\*|`")
    for ann in all_anns:
        for field in ("layer1Title", "layer1", "layer2Label", "layer2"):
            val = ann.get(field) or ""
            assert not raw_md.search(val) and "*" not in val and "`" not in val

    manifest_by_id = {c["id"]: c for c in manifest["chapters"]}
    for cid in ("ch001", "ch002"):
        assert manifest_by_id[cid]["hasRecap"] is True
        recap = chapters[cid].get("recap")
        assert isinstance(recap, dict) and len(recap.get("steps") or []) >= 3

    items = [item for sec in guidebook.get("sections", []) for item in sec.get("items", [])]
    assert len(items) >= 12


def test_tao_te_ching_preloaded_matches_rebuilt_canonical(tmp_path: Path) -> None:
    assert PRELOADED_RWM_PATH.is_file(), f"Missing preloaded sample at {PRELOADED_RWM_PATH}"
    rebuilt = tmp_path / "rebuilt.rwm"
    validate_and_build_rwm(BOOK_DIR / "raw", BOOK_DIR / "annotations", rebuilt)
    with zipfile.ZipFile(rebuilt) as fresh, zipfile.ZipFile(RWM_PATH) as shipped:
        assert fresh.namelist() == shipped.namelist()
        for entry in fresh.namelist():
            assert fresh.read(entry) == shipped.read(entry)
    assert PRELOADED_RWM_PATH.read_bytes() == RWM_PATH.read_bytes()
