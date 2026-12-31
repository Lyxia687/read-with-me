from __future__ import annotations

import argparse
import json
import math
import posixpath
import re
import zipfile
from pathlib import Path
from typing import Any, Mapping

from tools.rwm_schema import AnnotationSpec

SCHEMA_VERSION = "1.0"
MAX_ROADSIGN_CHARS = 60
DENSITY_CHAPTER_CHAR_THRESHOLD = 3000
MAX_CHARS_PER_ANNOTATION = 650
SOURCE_NOTE_END_TOLERANCE = 3
STANDALONE_SOURCE_NOTE_TITLE = "📖 原书原注"
FIXED_ZIP_DATETIME = (2026, 1, 1, 0, 0, 0)

SENTENCE_END_CHARS = frozenset("。！？；!?;")
CLAUSE_END_CHARS = frozenset("，、：,:—")
CLOSING_QUOTE_CHARS = frozenset("”’」』）)]》〉")

NUMBERED_H2_RE = re.compile(
    r"^(?:§\s*)?(?:\d+|[一二三四五六七八九十百千]+|[IVXLCDMivxlcdm]+)(?:[.\s、:：\-—].*)?$|^附注$"
)


class ValidationError(Exception):
    """Raised when raw inputs, annotations, offsets, or completeness checks fail."""


def _load_json_file(path: Path, label: str) -> Any:
    if not path.is_file():
        raise ValidationError(f"Missing required {label} file: {path}")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValidationError(f"Invalid UTF-8 JSON in {label} ({path}): {exc}") from exc


def _normalize_optional_str(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def _is_numbered_h2_heading(text: str) -> bool:
    return bool(NUMBERED_H2_RE.match(text.strip()))


def _find_all_occurrences(haystack: str, needle: str) -> list[int]:
    if not needle:
        return []
    positions: list[int] = []
    start = 0
    while True:
        idx = haystack.find(needle, start)
        if idx == -1:
            break
        positions.append(idx)
        start = idx + 1
    return positions


def _resolve_annotation_offsets(
    ann_id: str,
    block_id: str,
    block_text: str,
    exact_quote: str,
    raw_start: int,
    raw_end: int,
) -> tuple[int, int]:
    if not exact_quote:
        raise ValidationError(
            f"Annotation '{ann_id}' on block '{block_id}' has an empty exactQuote"
        )

    qlen = len(exact_quote)
    if 0 <= raw_start <= len(block_text) - qlen:
        if block_text[raw_start : raw_start + qlen] == exact_quote:
            return raw_start, raw_start + qlen

    occurrences = _find_all_occurrences(block_text, exact_quote)
    if not occurrences:
        preview = exact_quote if len(exact_quote) <= 40 else f"{exact_quote[:37]}..."
        raise ValidationError(
            f"Annotation '{ann_id}' exactQuote '{preview}' not found in block '{block_id}'"
        )
    if len(occurrences) > 1:
        raise ValidationError(
            f"Annotation '{ann_id}' exactQuote appears {len(occurrences)} times in block "
            f"'{block_id}', and startOffset={raw_start} (endOffset={raw_end}) matches none of {occurrences}"
        )

    resolved_start = occurrences[0]
    return resolved_start, resolved_start + qlen


def _assert_no_overlapping_annotations(
    block_id: str, annotations: list[AnnotationSpec]
) -> list[AnnotationSpec]:
    ordered = sorted(annotations, key=lambda a: (a.startOffset, a.endOffset, a.id))
    for idx in range(1, len(ordered)):
        prev_ann = ordered[idx - 1]
        curr_ann = ordered[idx]
        if (
            prev_ann.startOffset < curr_ann.endOffset
            and curr_ann.startOffset < prev_ann.endOffset
        ):
            raise ValidationError(
                f"Overlapping annotations in block '{block_id}': "
                f"'{prev_ann.id}' [{prev_ann.startOffset}, {prev_ann.endOffset}) overlaps "
                f"'{curr_ann.id}' [{curr_ann.startOffset}, {curr_ann.endOffset})"
            )
    return ordered


def _split_text_spans(
    text: str,
    end_chars: frozenset[str],
    base_offset: int = 0,
) -> list[tuple[int, int]]:
    spans: list[tuple[int, int]] = []
    n = len(text)
    seg_start = 0
    idx = 0
    all_end = SENTENCE_END_CHARS | end_chars

    while idx < n:
        ch = text[idx]
        if ch == "\n":
            spans.append((seg_start, idx))
            idx += 1
            seg_start = idx
            continue
        if ch in end_chars:
            idx += 1
            while idx < n and text[idx] in all_end:
                idx += 1
            while idx < n and text[idx] in CLOSING_QUOTE_CHARS:
                idx += 1
            spans.append((seg_start, idx))
            seg_start = idx
            continue
        idx += 1

    if seg_start < n:
        spans.append((seg_start, n))

    trimmed: list[tuple[int, int]] = []
    for s, e in spans:
        while s < e and text[s].isspace():
            s += 1
        while e > s and text[e - 1].isspace():
            e -= 1
        if s < e:
            trimmed.append((base_offset + s, base_offset + e))
    return trimmed


def _select_span_for_anchor(
    spans: list[tuple[int, int]], anchor_pos: int, fallback: tuple[int, int]
) -> tuple[int, int]:
    for s, e in spans:
        if s <= anchor_pos < e:
            return s, e
    # If anchor_pos landed on whitespace between spans, pick the closest preceding span
    preceding = [(s, e) for s, e in spans if e <= anchor_pos]
    if preceding:
        return preceding[-1]
    following = [(s, e) for s, e in spans if s > anchor_pos]
    if following:
        return following[0]
    return fallback


def _spans_overlap(a_start: int, a_end: int, b_start: int, b_end: int) -> bool:
    return a_start < b_end and b_start < a_end


def _compute_standalone_note_span(
    block_text: str,
    offset: int,
    existing_annotations: list[AnnotationSpec],
) -> tuple[int, int]:
    n = len(block_text)
    anchor_pos = min(n - 1, max(0, offset - 1 if offset > 0 else 0))
    while anchor_pos > 0 and block_text[anchor_pos].isspace():
        anchor_pos -= 1

    full_trimmed_start = 0
    while full_trimmed_start < n and block_text[full_trimmed_start].isspace():
        full_trimmed_start += 1
    full_trimmed_end = n
    while full_trimmed_end > full_trimmed_start and block_text[full_trimmed_end - 1].isspace():
        full_trimmed_end -= 1
    fallback_span = (
        (full_trimmed_start, full_trimmed_end)
        if full_trimmed_start < full_trimmed_end
        else (0, n)
    )

    sentence_spans = _split_text_spans(block_text, SENTENCE_END_CHARS)
    cand_start, cand_end = _select_span_for_anchor(
        sentence_spans, anchor_pos, fallback_span
    )

    companion_anns = [
        ann
        for ann in existing_annotations
        if not (
            ann.layer1Title == STANDALONE_SOURCE_NOTE_TITLE
            and ann.startOffset == cand_start
            and ann.endOffset == cand_end
        )
    ]
    if not any(
        _spans_overlap(cand_start, cand_end, ann.startOffset, ann.endOffset)
        for ann in companion_anns
    ):
        return cand_start, cand_end

    # Sentence overlaps an existing companion annotation (e.g. multi-clause sentence): refine to clause
    clause_spans = _split_text_spans(
        block_text[cand_start:cand_end],
        SENTENCE_END_CHARS | CLAUSE_END_CHARS,
        base_offset=cand_start,
    )
    clause_start, clause_end = _select_span_for_anchor(
        clause_spans, anchor_pos, (cand_start, cand_end)
    )

    non_matching_anns = [
        ann
        for ann in existing_annotations
        if not (
            ann.layer1Title == STANDALONE_SOURCE_NOTE_TITLE
            and ann.startOffset == clause_start
            and ann.endOffset == clause_end
        )
    ]
    if not any(
        _spans_overlap(clause_start, clause_end, ann.startOffset, ann.endOffset)
        for ann in non_matching_anns
    ):
        return clause_start, clause_end

    # Final clamp to the non-overlapping free window around anchor_pos
    left_bound = max(
        [clause_start]
        + [ann.endOffset for ann in existing_annotations if ann.endOffset <= anchor_pos]
    )
    right_bound = min(
        [clause_end]
        + [ann.startOffset for ann in existing_annotations if ann.startOffset > anchor_pos]
    )
    while left_bound < right_bound and block_text[left_bound].isspace():
        left_bound += 1
    while right_bound > left_bound and block_text[right_bound - 1].isspace():
        right_bound -= 1
    if left_bound < right_bound:
        return left_bound, right_bound

    raise ValidationError(
        f"Unable to synthesize non-overlapping sourceNote span at offset={offset}"
    )


def _contains_source_note(ann: AnnotationSpec, note_text: str) -> bool:
    # Multiple notes are stored as newline-separated entries. Match whole entries,
    # including embedded newlines, so a short note cannot vanish inside a longer one.
    fields = [ann.sourceNote]
    if ann.layer1Title == STANDALONE_SOURCE_NOTE_TITLE:
        fields.append(ann.layer1)
    return any(value and f"\n{note_text}\n" in f"\n{value}\n" for value in fields)


def _merge_source_notes_into_block_annotations(
    block_id: str,
    block_text: str,
    raw_source_notes: list[Mapping[str, Any]],
    block_annotations: list[AnnotationSpec],
    seen_ann_ids: set[str],
) -> tuple[list[AnnotationSpec], int]:
    preserved_count = 0
    if not raw_source_notes:
        return block_annotations, preserved_count

    if not block_text:
        raise ValidationError(
            f"Block '{block_id}' has sourceNotes but empty text"
        )

    merged = list(block_annotations)
    for idx, note in enumerate(raw_source_notes, start=1):
        note_text = str(note.get("text", "")).strip()
        if not note_text:
            continue
        preserved_count += 1

        raw_offset = int(note.get("offset", 0))
        offset = max(0, min(len(block_text), raw_offset))

        # 1. Check if note_text is already attached to an existing annotation on this block
        already_attached = any(
            _contains_source_note(ann, note_text)
            for ann in merged
        )
        if already_attached:
            continue

        # 2. Match companion annotation whose span contains offset or ends within 3 chars before offset
        companion_candidates: list[tuple[tuple[int, int], AnnotationSpec]] = []
        for ann in merged:
            if ann.layer1Title == STANDALONE_SOURCE_NOTE_TITLE:
                continue
            if ann.startOffset <= offset <= ann.endOffset + SOURCE_NOTE_END_TOLERANCE:
                if ann.startOffset < offset <= ann.endOffset or (
                    offset == 0 and ann.startOffset == 0
                ):
                    rank = (0, ann.endOffset - offset)
                elif offset > ann.endOffset:
                    rank = (1, offset - ann.endOffset)
                else:
                    rank = (2, 0)
                companion_candidates.append((rank, ann))

        if companion_candidates:
            companion_candidates.sort(key=lambda pair: pair[0])
            target_ann = companion_candidates[0][1]
            if target_ann.sourceNote:
                target_ann.sourceNote = f"{target_ann.sourceNote}\n{note_text}"
            else:
                target_ann.sourceNote = note_text
            continue

        # 3. Synthesize standalone "📖 原书原注" annotation on the sentence containing offset
        span_start, span_end = _compute_standalone_note_span(
            block_text, offset, merged
        )

        # If another standalone sourceNote already covers the exact same span, append to it
        existing_same_span = next(
            (
                ann
                for ann in merged
                if ann.layer1Title == STANDALONE_SOURCE_NOTE_TITLE
                and ann.startOffset == span_start
                and ann.endOffset == span_end
            ),
            None,
        )
        if existing_same_span is not None:
            existing_same_span.layer1 = f"{existing_same_span.layer1}\n{note_text}"
            continue

        raw_note_id = re.sub(
            r"[^A-Za-z0-9_-]+", "_", str(note.get("noteId") or f"n{idx}")
        ).strip("_") or f"n{idx}"
        base_id = f"ann_src_{block_id}_{raw_note_id}"
        syn_id = base_id
        suffix = 2
        while syn_id in seen_ann_ids:
            syn_id = f"{base_id}_{suffix}"
            suffix += 1
        seen_ann_ids.add(syn_id)

        merged.append(
            AnnotationSpec(
                id=syn_id,
                blockId=block_id,
                startOffset=span_start,
                endOffset=span_end,
                exactQuote=block_text[span_start:span_end],
                layer1Title=STANDALONE_SOURCE_NOTE_TITLE,
                layer1=note_text,
            )
        )

    ordered = _assert_no_overlapping_annotations(block_id, merged)

    # Final invariant: 100% of non-empty sourceNotes on this block must be preserved
    for note in raw_source_notes:
        note_text = str(note.get("text", "")).strip()
        if not note_text:
            continue
        is_preserved = any(
            _contains_source_note(ann, note_text)
            for ann in ordered
        )
        if not is_preserved:
            raise ValidationError(
                f"Failed to preserve sourceNote '{note.get('noteId')}' on block '{block_id}'"
            )

    return ordered, preserved_count


def _parse_roadsigns_entry(
    raw_roadsigns: Any,
    batch_label: str,
) -> list[tuple[str, str]]:
    if raw_roadsigns is None:
        return []
    pairs: list[tuple[str, str]] = []
    if isinstance(raw_roadsigns, Mapping):
        for block_id, text_val in raw_roadsigns.items():
            pairs.append(
                (str(block_id).strip(), _normalize_optional_str(text_val) or "")
            )
        return pairs
    if isinstance(raw_roadsigns, list):
        for idx, entry in enumerate(raw_roadsigns):
            if not isinstance(entry, Mapping) or "blockId" not in entry:
                raise ValidationError(
                    f"Invalid roadsign item #{idx} in {batch_label}: expected object with 'blockId'"
                )
            rs_val = entry.get("roadsign", entry.get("text"))
            pairs.append(
                (str(entry["blockId"]).strip(), _normalize_optional_str(rs_val) or "")
            )
        return pairs
    raise ValidationError(
        f"Invalid 'roadsigns' in {batch_label}: expected object or array"
    )


def _validate_recaps(
    recaps_path: Path, valid_chapter_ids: set[str]
) -> dict[str, dict[str, Any]]:
    if not recaps_path.is_file():
        return {}
    raw_recaps = _load_json_file(recaps_path, "recaps.json")
    if not isinstance(raw_recaps, Mapping):
        raise ValidationError("recaps.json must be a JSON object keyed by chapterId")

    validated: dict[str, dict[str, Any]] = {}
    for chapter_id, entry in raw_recaps.items():
        cid = str(chapter_id).strip()
        if cid not in valid_chapter_ids:
            raise ValidationError(
                f"recaps.json references unknown chapterId '{cid}'"
            )
        if not isinstance(entry, Mapping):
            raise ValidationError(f"Recap for '{cid}' must be a JSON object")

        title = _normalize_optional_str(entry.get("title"))
        intro = _normalize_optional_str(entry.get("intro"))
        raw_steps = entry.get("steps")
        if not title or not intro:
            raise ValidationError(
                f"Recap for '{cid}' requires non-empty 'title' and 'intro'"
            )
        if not isinstance(raw_steps, list) or not raw_steps:
            raise ValidationError(
                f"Recap for '{cid}' requires a non-empty 'steps' list"
            )
        steps: list[str] = []
        for s_idx, step in enumerate(raw_steps):
            s_txt = _normalize_optional_str(step)
            if not s_txt:
                raise ValidationError(
                    f"Recap for '{cid}' has empty step at index {s_idx}"
                )
            steps.append(s_txt)

        recap_obj: dict[str, Any] = {
            "title": title,
            "intro": intro,
            "steps": steps,
        }
        next_hook = _normalize_optional_str(entry.get("nextHook"))
        if next_hook is not None:
            recap_obj["nextHook"] = next_hook
        validated[cid] = recap_obj

    return validated


def _validate_guidebook(
    guidebook_path: Path,
) -> tuple[dict[str, Any] | None, str | None]:
    if not guidebook_path.is_file():
        return None, None
    raw_gb = _load_json_file(guidebook_path, "guidebook.json")
    if not isinstance(raw_gb, Mapping):
        raise ValidationError("guidebook.json must be a JSON object")

    gb_title = _normalize_optional_str(
        raw_gb.get("title") or raw_gb.get("guidebookTitle")
    )
    raw_sections = raw_gb.get("sections")
    if not isinstance(raw_sections, list) or not raw_sections:
        raise ValidationError("guidebook.json requires a non-empty 'sections' array")

    sections: list[dict[str, Any]] = []
    seen_sec_ids: set[str] = set()
    for s_idx, sec in enumerate(raw_sections):
        if not isinstance(sec, Mapping):
            raise ValidationError(
                f"guidebook.json section #{s_idx} must be an object"
            )
        sec_id = _normalize_optional_str(sec.get("id"))
        sec_title = _normalize_optional_str(sec.get("title"))
        raw_items = sec.get("items")
        if not sec_id or not sec_title:
            raise ValidationError(
                f"guidebook.json section #{s_idx} requires non-empty 'id' and 'title'"
            )
        if sec_id in seen_sec_ids:
            raise ValidationError(
                f"Duplicate guidebook section id '{sec_id}' in guidebook.json"
            )
        seen_sec_ids.add(sec_id)
        if not isinstance(raw_items, list) or not raw_items:
            raise ValidationError(
                f"guidebook.json section '{sec_id}' requires a non-empty 'items' array"
            )

        items: list[dict[str, Any]] = []
        for i_idx, item in enumerate(raw_items):
            if not isinstance(item, Mapping):
                raise ValidationError(
                    f"guidebook.json item #{i_idx} in section '{sec_id}' must be an object"
                )
            term = _normalize_optional_str(item.get("term"))
            summary = _normalize_optional_str(item.get("summary"))
            if not term or not summary:
                raise ValidationError(
                    f"guidebook.json item #{i_idx} in section '{sec_id}' requires non-empty 'term' and 'summary'"
                )
            clean_item: dict[str, Any] = {
                "term": term,
            }
            tag = _normalize_optional_str(item.get("tag"))
            if tag is not None:
                clean_item["tag"] = tag
            clean_item["summary"] = summary
            detail = _normalize_optional_str(item.get("detail"))
            if detail is not None:
                clean_item["detail"] = detail
            items.append(clean_item)

        sections.append(
            {
                "id": sec_id,
                "title": sec_title,
                "items": items,
            }
        )

    payload: dict[str, Any] = {}
    if gb_title is not None:
        payload["title"] = gb_title
    payload["sections"] = sections
    return payload, gb_title


def _writestr_deterministic(
    zf: zipfile.ZipFile, arcname: str, content: bytes | str
) -> None:
    raw_bytes = content.encode("utf-8") if isinstance(content, str) else content
    zinfo = zipfile.ZipInfo(filename=arcname, date_time=FIXED_ZIP_DATETIME)
    zinfo.compress_type = zipfile.ZIP_DEFLATED
    zinfo.flag_bits |= 0x800  # Explicit UTF-8 filename flag
    zinfo.external_attr = 0o644 << 16
    zf.writestr(zinfo, raw_bytes)


def validate_and_build_rwm(
    raw_dir: Path | str,
    annotations_dir: Path | str,
    output_rwm: Path | str,
    strict_completeness: bool = True,
) -> dict[str, Any]:
    raw_path = Path(raw_dir)
    ann_path = Path(annotations_dir)
    out_path = Path(output_rwm)

    book_raw = _load_json_file(raw_path / "book_raw.json", "book_raw.json")
    if not isinstance(book_raw, Mapping):
        raise ValidationError("book_raw.json root must be a JSON object")

    book_id = _normalize_optional_str(book_raw.get("bookId"))
    if not book_id:
        raise ValidationError("book_raw.json requires a non-empty 'bookId'")

    raw_chapters = book_raw.get("chapters")
    if not isinstance(raw_chapters, list) or not raw_chapters:
        raise ValidationError("book_raw.json requires a non-empty 'chapters' array")

    cover_file = _normalize_optional_str(book_raw.get("coverFile"))
    if cover_file is not None and not (raw_path / cover_file).is_file():
        raise ValidationError(
            f"Declared coverFile '{cover_file}' not found in {raw_path}"
        )

    # Collect assets from book_raw['assets'] and raw_dir/assets
    asset_map: dict[str, Path] = {}
    for declared_asset in book_raw.get("assets", []) or []:
        rel_posix = str(declared_asset).replace("\\", "/").lstrip("/")
        disk_asset = raw_path / Path(rel_posix)
        if not disk_asset.is_file():
            raise ValidationError(
                f"Declared asset '{rel_posix}' not found at {disk_asset}"
            )
        asset_map[rel_posix] = disk_asset

    assets_dir = raw_path / "assets"
    if assets_dir.is_dir():
        for disk_file in sorted(assets_dir.rglob("*")):
            if disk_file.is_file():
                rel_posix = posixpath.join(
                    "assets",
                    disk_file.relative_to(assets_dir).as_posix(),
                )
                asset_map.setdefault(rel_posix, disk_file)

    # Index raw chapters and blocks
    chapter_ids: set[str] = set()
    blocks_by_id: dict[str, dict[str, Any]] = {}
    for ch_idx, ch in enumerate(raw_chapters):
        if not isinstance(ch, Mapping):
            raise ValidationError(f"Chapter #{ch_idx} in book_raw.json must be an object")
        cid = _normalize_optional_str(ch.get("id"))
        if not cid:
            raise ValidationError(f"Chapter #{ch_idx} missing 'id'")
        if cid in chapter_ids:
            raise ValidationError(f"Duplicate chapter id '{cid}' in book_raw.json")
        chapter_ids.add(cid)

        raw_blocks = ch.get("blocks")
        if not isinstance(raw_blocks, list) or not raw_blocks:
            raise ValidationError(f"Chapter '{cid}' must contain a non-empty 'blocks' array")

        for b_idx, blk in enumerate(raw_blocks):
            if not isinstance(blk, Mapping):
                raise ValidationError(
                    f"Block #{b_idx} in chapter '{cid}' must be an object"
                )
            bid = _normalize_optional_str(blk.get("id"))
            btype = _normalize_optional_str(blk.get("type"))
            if not bid or btype not in ("heading", "paragraph", "epigraph", "image"):
                raise ValidationError(
                    f"Invalid block #{b_idx} in chapter '{cid}': id={bid!r}, type={btype!r}"
                )
            if bid in blocks_by_id:
                raise ValidationError(f"Duplicate block id '{bid}' in book_raw.json")

            btext = str(blk.get("text", ""))
            for span in blk.get("styles", []) or []:
                s_start = int(span.get("start", -1))
                s_end = int(span.get("end", -1))
                if not (0 <= s_start < s_end <= len(btext)):
                    raise ValidationError(
                        f"Invalid style span [{s_start}, {s_end}) on block '{bid}' (len={len(btext)})"
                    )

            if btype == "image":
                img_src = _normalize_optional_str(blk.get("src"))
                if not img_src:
                    raise ValidationError(f"Image block '{bid}' missing 'src'")
                norm_src = img_src.replace("\\", "/").lstrip("/")
                if norm_src not in asset_map:
                    candidate_disk = raw_path / Path(norm_src)
                    if candidate_disk.is_file():
                        asset_map[norm_src] = candidate_disk
                    else:
                        raise ValidationError(
                            f"Image block '{bid}' references missing asset '{norm_src}'"
                        )

            blocks_by_id[bid] = dict(blk)

    # Load annotation batches
    roadsigns_by_block: dict[str, str] = {}
    annotations_by_block: dict[str, list[AnnotationSpec]] = {}
    seen_ann_ids: set[str] = set()

    if not ann_path.is_dir():
        raise ValidationError(f"Annotations directory does not exist: {ann_path}")

    batches_dir = ann_path / "batches"
    if batches_dir.is_dir():
        batch_files = sorted(batches_dir.glob("*.json"))
    else:
        batch_files = sorted(ann_path.glob("batch*.json"))

    for batch_file in batch_files:
        batch_data = _load_json_file(batch_file, f"annotation batch {batch_file.name}")
        if not isinstance(batch_data, Mapping):
            raise ValidationError(f"Batch file {batch_file} must contain a JSON object")

        for block_id, roadsign_text in _parse_roadsigns_entry(
            batch_data.get("roadsigns"), batch_file.name
        ):
            if block_id not in blocks_by_id:
                raise ValidationError(
                    f"Roadsign in {batch_file.name} references unknown blockId '{block_id}'"
                )
            target_blk = blocks_by_id[block_id]
            if target_blk.get("type") != "heading":
                raise ValidationError(
                    f"Roadsign in {batch_file.name} targets non-heading block '{block_id}' "
                    f"(type={target_blk.get('type')!r})"
                )
            if not roadsign_text:
                continue
            if len(roadsign_text) > MAX_ROADSIGN_CHARS:
                raise ValidationError(
                    f"Roadsign on heading '{block_id}' exceeds {MAX_ROADSIGN_CHARS} chars "
                    f"(got {len(roadsign_text)} chars)"
                )
            existing_rs = roadsigns_by_block.get(block_id)
            if existing_rs is not None and existing_rs != roadsign_text:
                raise ValidationError(
                    f"Conflicting roadsigns for heading '{block_id}' across batches"
                )
            roadsigns_by_block[block_id] = roadsign_text

        raw_anns = batch_data.get("annotations", [])
        if raw_anns is None:
            raw_anns = []
        if not isinstance(raw_anns, list):
            raise ValidationError(
                f"'annotations' in {batch_file.name} must be a JSON array"
            )

        for a_idx, raw_ann in enumerate(raw_anns):
            if not isinstance(raw_ann, Mapping):
                raise ValidationError(
                    f"Annotation #{a_idx} in {batch_file.name} must be a JSON object"
                )
            ann_id = _normalize_optional_str(raw_ann.get("id"))
            block_id = _normalize_optional_str(raw_ann.get("blockId"))
            layer1_title = _normalize_optional_str(raw_ann.get("layer1Title"))
            layer1_body = _normalize_optional_str(raw_ann.get("layer1"))
            if not ann_id or not block_id or not layer1_title or not layer1_body:
                raise ValidationError(
                    f"Annotation #{a_idx} in {batch_file.name} requires non-empty "
                    f"'id', 'blockId', 'layer1Title', and 'layer1'"
                )
            if ann_id in seen_ann_ids:
                raise ValidationError(
                    f"Duplicate annotation id '{ann_id}' in {batch_file.name}"
                )
            seen_ann_ids.add(ann_id)

            if block_id not in blocks_by_id:
                raise ValidationError(
                    f"Annotation '{ann_id}' in {batch_file.name} references unknown blockId '{block_id}'"
                )
            target_blk = blocks_by_id[block_id]
            if target_blk.get("type") == "image":
                raise ValidationError(
                    f"Annotation '{ann_id}' cannot target image block '{block_id}'"
                )

            if "exactQuote" not in raw_ann or raw_ann["exactQuote"] is None:
                raise ValidationError(
                    f"Annotation '{ann_id}' missing 'exactQuote'"
                )
            exact_quote = str(raw_ann["exactQuote"])
            try:
                raw_start = (
                    int(raw_ann["startOffset"])
                    if raw_ann.get("startOffset") is not None
                    else -1
                )
                raw_end = (
                    int(raw_ann["endOffset"])
                    if raw_ann.get("endOffset") is not None
                    else -1
                )
            except (TypeError, ValueError) as exc:
                raise ValidationError(
                    f"Annotation '{ann_id}' has non-integer startOffset/endOffset"
                ) from exc

            block_text = str(target_blk.get("text", ""))
            resolved_start, resolved_end = _resolve_annotation_offsets(
                ann_id=ann_id,
                block_id=block_id,
                block_text=block_text,
                exact_quote=exact_quote,
                raw_start=raw_start,
                raw_end=raw_end,
            )

            layer2_body = _normalize_optional_str(raw_ann.get("layer2"))
            layer2_label = _normalize_optional_str(raw_ann.get("layer2Label"))
            if layer2_body is not None and layer2_label is None:
                layer2_label = "展开延伸解读"
            if layer2_body is None:
                layer2_label = None

            source_note = _normalize_optional_str(raw_ann.get("sourceNote"))

            annotations_by_block.setdefault(block_id, []).append(
                AnnotationSpec(
                    id=ann_id,
                    blockId=block_id,
                    startOffset=resolved_start,
                    endOffset=resolved_end,
                    exactQuote=exact_quote,
                    layer1Title=layer1_title,
                    layer1=layer1_body,
                    layer2Label=layer2_label,
                    layer2=layer2_body,
                    sourceNote=source_note,
                )
            )

    # Validate non-overlapping companion annotations per block before merging sourceNotes
    for block_id, block_anns in list(annotations_by_block.items()):
        annotations_by_block[block_id] = _assert_no_overlapping_annotations(
            block_id, block_anns
        )

    recaps_by_chapter = _validate_recaps(ann_path / "recaps.json", chapter_ids)
    guidebook_payload, gb_file_title = _validate_guidebook(ann_path / "guidebook.json")

    # Build chapters, merge sourceNotes, verify lossless text & completeness gates
    built_chapters: list[dict[str, Any]] = []
    manifest_chapters: list[dict[str, Any]] = []
    total_annotations = 0
    total_source_notes = 0

    for ch_idx, raw_ch in enumerate(raw_chapters):
        cid = str(raw_ch["id"])
        ctitle = str(raw_ch.get("title") or f"第 {ch_idx + 1} 章")
        corder = int(raw_ch.get("order", ch_idx + 1))

        built_blocks: list[dict[str, Any]] = []
        chapter_ann_count = 0

        for raw_blk in raw_ch["blocks"]:
            bid = str(raw_blk["id"])
            btype = str(raw_blk["type"])
            raw_text = str(raw_blk.get("text", ""))

            block_anns, preserved_notes = _merge_source_notes_into_block_annotations(
                block_id=bid,
                block_text=raw_text,
                raw_source_notes=list(raw_blk.get("sourceNotes", []) or []),
                block_annotations=annotations_by_block.get(bid, []),
                seen_ann_ids=seen_ann_ids,
            )
            total_source_notes += preserved_notes

            # Verify every annotation slice matches exactQuote in raw_text
            for ann in block_anns:
                if raw_text[ann.startOffset : ann.endOffset] != ann.exactQuote:
                    raise ValidationError(
                        f"Offset verification failed for annotation '{ann.id}' on block '{bid}'"
                    )

            built_blk: dict[str, Any] = {
                "type": btype,
                "id": bid,
                "text": raw_text,
            }
            if raw_blk.get("level") is not None:
                built_blk["level"] = int(raw_blk["level"])

            if btype == "heading":
                rs = roadsigns_by_block.get(bid)
                if rs:
                    built_blk["roadsign"] = rs
                elif (
                    strict_completeness
                    and built_blk.get("level") == 2
                    and _is_numbered_h2_heading(raw_text)
                ):
                    raise ValidationError(
                        f"Completeness check failed: numbered h2 heading '{bid}' "
                        f"({raw_text!r}) in chapter '{cid}' is missing a roadsign"
                    )

            raw_styles = raw_blk.get("styles")
            if raw_styles:
                built_blk["styles"] = [dict(sp) for sp in raw_styles]

            if block_anns:
                built_blk["annotations"] = [ann.to_dict() for ann in block_anns]
                chapter_ann_count += len(block_anns)
                total_annotations += len(block_anns)

            if raw_blk.get("src") is not None:
                built_blk["src"] = str(raw_blk["src"]).replace("\\", "/").lstrip("/")
            if raw_blk.get("caption") is not None:
                built_blk["caption"] = str(raw_blk["caption"])

            # Hard lossless text invariant
            if built_blk["text"] != raw_text:
                raise ValidationError(
                    f"Lossless text check failed on block '{bid}'"
                )

            built_blocks.append(built_blk)

        word_count = sum(len(b["text"]) for b in built_blocks)
        raw_word_count = sum(len(str(b.get("text", ""))) for b in raw_ch["blocks"])
        if word_count != raw_word_count:
            raise ValidationError(
                f"Lossless chapter character count mismatch in '{cid}': {word_count} != {raw_word_count}"
            )

        if strict_completeness and word_count > DENSITY_CHAPTER_CHAR_THRESHOLD:
            min_required = math.ceil(word_count / MAX_CHARS_PER_ANNOTATION)
            if chapter_ann_count < min_required:
                raise ValidationError(
                    f"Completeness check failed: chapter '{cid}' ({word_count} chars) has "
                    f"{chapter_ann_count} annotations, below minimum {min_required} "
                    f"(>= 1 per {MAX_CHARS_PER_ANNOTATION} chars)"
                )

        chapter_payload: dict[str, Any] = {
            "id": cid,
            "title": ctitle,
            "blocks": built_blocks,
        }
        has_recap = cid in recaps_by_chapter
        if has_recap:
            chapter_payload["recap"] = recaps_by_chapter[cid]

        built_chapters.append(chapter_payload)
        manifest_chapters.append(
            {
                "id": cid,
                "title": ctitle,
                "order": corder,
                "wordCount": word_count,
                "hasRecap": has_recap,
            }
        )

    # Full-book concatenated block equality check
    raw_all_texts = [
        str(b.get("text", "")) for ch in raw_chapters for b in ch["blocks"]
    ]
    built_all_texts = [
        b["text"] for ch in built_chapters for b in ch["blocks"]
    ]
    if built_all_texts != raw_all_texts:
        raise ValidationError(
            "Full-book lossless block text verification failed"
        )

    meta = book_raw.get("metadata") if isinstance(book_raw.get("metadata"), Mapping) else {}
    guidebook_title = (
        _normalize_optional_str(book_raw.get("guidebookTitle"))
        or _normalize_optional_str(meta.get("guidebookTitle"))
        or gb_file_title
        or ("随书小手账" if guidebook_payload is not None else None)
    )

    manifest: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "bookId": book_id,
        "title": str(meta.get("title") or book_raw.get("title") or "未命名图书"),
        "subtitle": str(meta.get("subtitle", book_raw.get("subtitle", "")) or ""),
        "author": str(meta.get("author", book_raw.get("author", "")) or ""),
        "translator": str(meta.get("translator", book_raw.get("translator", "")) or ""),
        "publisher": str(meta.get("publisher", book_raw.get("publisher", "")) or ""),
        "language": str(meta.get("language") or book_raw.get("language") or "zh"),
        "coverFile": cover_file,
    }
    if guidebook_title is not None:
        manifest["guidebookTitle"] = guidebook_title
    manifest["chapters"] = manifest_chapters

    # Write deterministic UTF-8 .rwm ZIP package
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_path.with_suffix(f"{out_path.suffix}.tmp")
    try:
        with zipfile.ZipFile(tmp_out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            _writestr_deterministic(
                zf,
                "manifest.json",
                json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            )
            if cover_file is not None:
                _writestr_deterministic(
                    zf, cover_file, (raw_path / cover_file).read_bytes()
                )
            for asset_arcname in sorted(asset_map):
                _writestr_deterministic(
                    zf, asset_arcname, asset_map[asset_arcname].read_bytes()
                )
            if guidebook_payload is not None:
                _writestr_deterministic(
                    zf,
                    "guidebook.json",
                    json.dumps(guidebook_payload, ensure_ascii=False, indent=2) + "\n",
                )
            for chapter_payload in built_chapters:
                _writestr_deterministic(
                    zf,
                    f"chapters/{chapter_payload['id']}.json",
                    json.dumps(chapter_payload, ensure_ascii=False, indent=2) + "\n",
                )
        tmp_out.replace(out_path)
    finally:
        if tmp_out.exists():
            tmp_out.unlink(missing_ok=True)

    return {
        "bookId": book_id,
        "outputPath": str(out_path),
        "manifest": manifest,
        "chapterCount": len(built_chapters),
        "annotationCount": total_annotations,
        "roadsignCount": len(roadsigns_by_block),
        "sourceNotesPreserved": total_source_notes,
        "hasGuidebook": guidebook_payload is not None,
        "recapCount": len(recaps_by_chapter),
        "strictCompleteness": strict_completeness,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate, merge source footnotes, and package an offline .rwm companion book archive."
    )
    parser.add_argument(
        "--raw",
        required=True,
        help="Path to raw extracted book directory containing book_raw.json",
    )
    parser.add_argument(
        "--annotations",
        required=True,
        help="Path to annotations directory containing batches/*.json and optional guidebook.json / recaps.json",
    )
    parser.add_argument(
        "--out",
        required=True,
        help="Output .rwm file path",
    )
    parser.add_argument(
        "--partial",
        action="store_true",
        help="Skip full-book roadsign/density completeness gates while enforcing lossless text and offset integrity",
    )
    args = parser.parse_args(argv)

    summary = validate_and_build_rwm(
        raw_dir=Path(args.raw),
        annotations_dir=Path(args.annotations),
        output_rwm=Path(args.out),
        strict_completeness=not args.partial,
    )
    print(
        f"Built {summary['outputPath']} "
        f"(bookId={summary['bookId']}, chapters={summary['chapterCount']}, "
        f"annotations={summary['annotationCount']}, roadsigns={summary['roadsignCount']}, "
        f"sourceNotes={summary['sourceNotesPreserved']}, strict={summary['strictCompleteness']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
