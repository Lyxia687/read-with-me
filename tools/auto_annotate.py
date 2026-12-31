from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Mapping

from tools.build_rwm import (
    MAX_ROADSIGN_CHARS,
    ValidationError,
    _assert_no_overlapping_annotations,
    _is_numbered_h2_heading,
    _parse_roadsigns_entry,
    _resolve_annotation_offsets,
    validate_and_build_rwm,
)
from tools.extract_epub import extract_epub
from tools.rwm_schema import AnnotationSpec

DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
DEFAULT_OPENAI_API_KEY_ENV = "OPENAI_API_KEY"

DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
DEFAULT_GEMINI_API_KEY_ENV = "GEMINI_API_KEY"

DEFAULT_GUIDE_PATH = Path(__file__).resolve().parents[1] / "docs" / "COMMENTARY_GUIDE.md"

_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_MD_BOLD_RE = re.compile(r"\*\*([^\n*]+)\*\*")
_MD_ITALIC_RE = re.compile(r"\*([^\n*]+)\*")
_MD_CODE_RE = re.compile(r"`([^`\n]+)`")


class BatchValidationError(Exception):
    """Raised when an LLM-generated annotation, recap, or guidebook JSON fails checks."""


class LLMRequestError(Exception):
    """Raised when an HTTP/network call to the LLM provider fails."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.retryable = retryable


def is_loopback_base_url(base_url: str) -> bool:
    """Return True only when the parsed URL hostname is an explicit loopback host."""
    try:
        host = (urllib.parse.urlparse(base_url).hostname or "").strip().lower()
    except ValueError:
        return False
    return host in {"localhost", "127.0.0.1", "::1"}


def _redact_secret(text: str, secret: str) -> str:
    if not text or not secret:
        return text
    return text.replace(secret, "[REDACTED]")


def strip_json_fences(raw_text: str) -> str:
    """Extract a clean JSON object string from plain, fenced, or prose-wrapped LLM output."""
    text = raw_text.strip()
    if not text:
        raise BatchValidationError("模型返回了空内容，期望得到合法 JSON 对象。")

    fence_match = _FENCE_RE.search(text)
    if fence_match:
        text = fence_match.group(1).strip()

    if text.startswith("{") and text.endswith("}"):
        return text

    # Scan for the outermost balanced {...} object while respecting JSON strings/escapes
    start = text.find("{")
    if start == -1:
        raise BatchValidationError("模型输出中未找到 JSON 对象（缺少 '{'）。")

    depth = 0
    in_string = False
    escaped = False
    end = -1
    for idx in range(start, len(text)):
        ch = text[idx]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                end = idx
                break

    if end == -1:
        last_brace = text.rfind("}")
        if last_brace > start:
            return text[start : last_brace + 1]
        raise BatchValidationError("模型输出的 JSON 对象不完整（缺少闭合 '}'）。")
    return text[start : end + 1]


def sanitize_plain_text(value: Any) -> str:
    """Normalize plain-text commentary fields by removing stray Markdown markers."""
    if value is None:
        return ""
    text = str(value).strip()
    text = _MD_BOLD_RE.sub(r"\1", text)
    text = _MD_ITALIC_RE.sub(r"\1", text)
    text = _MD_CODE_RE.sub(r"\1", text)
    text = text.replace("*", "").replace("`", "")
    return text.strip()


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(f"{path.suffix}.tmp")
    try:
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        tmp_path.replace(path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def build_openai_request(
    *,
    base_url: str,
    model: str,
    api_key: str,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.6,
) -> urllib.request.Request:
    clean_base = base_url.rstrip("/")
    url = (
        clean_base
        if clean_base.endswith("/chat/completions")
        else f"{clean_base}/chat/completions"
    )
    body = {
        "model": model,
        "temperature": temperature,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return urllib.request.Request(
        url=url,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )


def parse_openai_response(raw_bytes: bytes) -> str:
    try:
        data = json.loads(raw_bytes.decode("utf-8"))
        choices = data.get("choices")
        if not isinstance(choices, list) or not choices:
            raise BatchValidationError("OpenAI 兼容接口响应缺少 choices 数组。")
        content = choices[0].get("message", {}).get("content")
        if not isinstance(content, str) or not content.strip():
            raise BatchValidationError("OpenAI 兼容接口响应 content 为空。")
        return content
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BatchValidationError(f"无法解析 OpenAI 兼容接口响应 JSON：{exc}") from exc


def build_gemini_request(
    *,
    base_url: str,
    model: str,
    api_key: str,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.6,
) -> urllib.request.Request:
    clean_base = base_url.rstrip("/")
    model_path = model if model.startswith("models/") else f"models/{model}"
    url = f"{clean_base}/{model_path}:generateContent"
    body = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "responseMimeType": "application/json",
        },
    }
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if api_key:
        headers["x-goog-api-key"] = api_key
    return urllib.request.Request(
        url=url,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )


def parse_gemini_response(raw_bytes: bytes) -> str:
    try:
        data = json.loads(raw_bytes.decode("utf-8"))
        candidates = data.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            raise BatchValidationError("Gemini 接口响应缺少 candidates。")
        parts = candidates[0].get("content", {}).get("parts")
        if not isinstance(parts, list) or not parts:
            raise BatchValidationError("Gemini 接口响应缺少 content.parts。")
        text = "".join(str(p.get("text", "")) for p in parts if isinstance(p, Mapping)).strip()
        if not text:
            raise BatchValidationError("Gemini 接口响应文本为空。")
        return text
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BatchValidationError(f"无法解析 Gemini 接口响应 JSON：{exc}") from exc


def make_http_completer(
    *,
    provider: str,
    base_url: str,
    model: str,
    api_key: str,
    temperature: float = 0.6,
    timeout: int = 120,
    urlopen_fn: Callable[..., Any] = urllib.request.urlopen,
) -> Callable[[str, str], str]:
    if provider not in ("openai", "gemini"):
        raise ValueError(f"Unsupported provider: {provider!r} (expected 'openai' or 'gemini')")

    def complete(system_prompt: str, user_prompt: str) -> str:
        if provider == "openai":
            req = build_openai_request(
                base_url=base_url,
                model=model,
                api_key=api_key,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=temperature,
            )
            parser = parse_openai_response
        else:
            req = build_gemini_request(
                base_url=base_url,
                model=model,
                api_key=api_key,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=temperature,
            )
            parser = parse_gemini_response

        try:
            with urlopen_fn(req, timeout=timeout) as resp:
                raw_bytes = resp.read()
        except urllib.error.HTTPError as exc:
            err_body = ""
            try:
                err_body = exc.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            safe_body = _redact_secret(err_body or str(exc.reason), api_key)
            retryable = exc.code in (408, 429) or exc.code >= 500
            raise LLMRequestError(
                f"LLM HTTP {exc.code} 错误：{safe_body}",
                status_code=exc.code,
                retryable=retryable,
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", str(exc))
            raise LLMRequestError(
                f"LLM 网络请求失败：{_redact_secret(str(reason), api_key)}",
                retryable=True,
            ) from exc

        return parser(raw_bytes)

    return complete


def validate_batch_payload(
    batch_raw: Mapping[str, Any],
    payload: Any,
    *,
    strict_roadsigns: bool = True,
) -> dict[str, Any]:
    """Validate and normalize a single batch annotation JSON against raw blocks."""
    if not isinstance(payload, Mapping):
        raise BatchValidationError("批次输出必须是 JSON 对象。")

    batch_id = str(batch_raw.get("batchId") or payload.get("batchId") or "batch_01").strip()
    raw_blocks = batch_raw.get("blocks")
    if not isinstance(raw_blocks, list) or not raw_blocks:
        raise BatchValidationError(f"原始批次 {batch_id} 缺少 blocks 数组。")

    blocks_by_id: dict[str, Mapping[str, Any]] = {
        str(b["id"]): b for b in raw_blocks if isinstance(b, Mapping) and b.get("id")
    }

    try:
        rs_pairs = _parse_roadsigns_entry(payload.get("roadsigns"), batch_id)
    except ValidationError as exc:
        raise BatchValidationError(str(exc)) from exc

    clean_roadsigns: dict[str, str] = {}
    for block_id, rs_raw in rs_pairs:
        if block_id not in blocks_by_id:
            raise BatchValidationError(f"roadsigns 引用了不存在的 blockId '{block_id}'。")
        blk = blocks_by_id[block_id]
        if blk.get("type") != "heading":
            raise BatchValidationError(f"roadsigns 目标 '{block_id}' 不是 heading 块。")
        rs_clean = sanitize_plain_text(rs_raw)
        if not rs_clean:
            continue
        if len(rs_clean) > MAX_ROADSIGN_CHARS:
            rs_clean = rs_clean[: MAX_ROADSIGN_CHARS - 1].rstrip("，、；： ") + "…"
        clean_roadsigns[block_id] = rs_clean

    if strict_roadsigns:
        for blk in raw_blocks:
            if (
                blk.get("type") == "heading"
                and blk.get("level") == 2
                and _is_numbered_h2_heading(str(blk.get("text", "")))
            ):
                bid = str(blk["id"])
                if bid not in clean_roadsigns:
                    raise BatchValidationError(
                        f"缺少编号小节 heading '{bid}'（{blk.get('text')!r}）的 roadsign。"
                    )

    raw_anns = payload.get("annotations", [])
    if raw_anns is None:
        raw_anns = []
    if not isinstance(raw_anns, list):
        raise BatchValidationError("'annotations' 必须是 JSON 数组。")

    by_block: dict[str, list[AnnotationSpec]] = {}
    seen_ids: set[str] = set()
    for idx, item in enumerate(raw_anns, start=1):
        if not isinstance(item, Mapping):
            raise BatchValidationError(f"annotations[{idx - 1}] 必须是 JSON 对象。")
        block_id = str(item.get("blockId") or "").strip()
        if block_id not in blocks_by_id:
            raise BatchValidationError(f"批注 #{idx} 引用了不存在的 blockId '{block_id}'。")
        blk = blocks_by_id[block_id]
        if blk.get("type") == "image":
            raise BatchValidationError(f"批注 #{idx} 不能锚定图片块 '{block_id}'。")

        ann_id = str(item.get("id") or f"ann_{batch_id}_{idx:02d}").strip()
        if ann_id in seen_ids:
            ann_id = f"{ann_id}_{idx}"
        seen_ids.add(ann_id)

        exact_quote = str(item.get("exactQuote") or "")
        if not exact_quote:
            raise BatchValidationError(f"批注 '{ann_id}' 缺少非空 exactQuote。")

        try:
            raw_start = int(item.get("startOffset", -1)) if item.get("startOffset") is not None else -1
            raw_end = int(item.get("endOffset", -1)) if item.get("endOffset") is not None else -1
            start_off, end_off = _resolve_annotation_offsets(
                ann_id=ann_id,
                block_id=block_id,
                block_text=str(blk.get("text", "")),
                exact_quote=exact_quote,
                raw_start=raw_start,
                raw_end=raw_end,
            )
        except (TypeError, ValueError, ValidationError) as exc:
            raise BatchValidationError(str(exc)) from exc

        layer1_title = sanitize_plain_text(item.get("layer1Title")) or "三秒人话"
        layer1 = sanitize_plain_text(item.get("layer1"))
        if not layer1:
            raise BatchValidationError(f"批注 '{ann_id}' 缺少非空 layer1 解读。")

        layer2 = sanitize_plain_text(item.get("layer2")) or None
        layer2_label = sanitize_plain_text(item.get("layer2Label")) or None
        if layer2 and not layer2_label:
            layer2_label = "展开延伸解读"
        if not layer2:
            layer2_label = None

        source_note = sanitize_plain_text(item.get("sourceNote")) or None
        by_block.setdefault(block_id, []).append(
            AnnotationSpec(
                id=ann_id,
                blockId=block_id,
                startOffset=start_off,
                endOffset=end_off,
                exactQuote=exact_quote,
                layer1Title=layer1_title,
                layer1=layer1,
                layer2Label=layer2_label,
                layer2=layer2,
                sourceNote=source_note,
            )
        )

    ordered_anns: list[dict[str, Any]] = []
    block_order = {str(b["id"]): i for i, b in enumerate(raw_blocks)}
    for block_id in sorted(by_block, key=lambda bid: block_order.get(bid, 999999)):
        try:
            checked = _assert_no_overlapping_annotations(block_id, by_block[block_id])
        except ValidationError as exc:
            raise BatchValidationError(str(exc)) from exc
        ordered_anns.extend(ann.to_dict() for ann in checked)

    return {
        "batchId": batch_id,
        "roadsigns": clean_roadsigns,
        "annotations": ordered_anns,
    }


def validate_recaps_payload(
    chapters: list[Mapping[str, Any]], payload: Any
) -> dict[str, dict[str, Any]]:
    if not isinstance(payload, Mapping):
        raise BatchValidationError("recaps 输出必须是按 chapterId 索引的 JSON 对象。")
    valid_ids = {str(ch["id"]) for ch in chapters}
    cleaned: dict[str, dict[str, Any]] = {}
    for cid, entry in payload.items():
        scid = str(cid).strip()
        if scid not in valid_ids or not isinstance(entry, Mapping):
            continue
        title = sanitize_plain_text(entry.get("title"))
        intro = sanitize_plain_text(entry.get("intro"))
        raw_steps = entry.get("steps")
        if not title or not intro or not isinstance(raw_steps, list):
            raise BatchValidationError(f"章节 '{scid}' 的茶歇回顾缺少 title/intro/steps。")
        steps = [sanitize_plain_text(s) for s in raw_steps if sanitize_plain_text(s)]
        if not steps:
            raise BatchValidationError(f"章节 '{scid}' 的茶歇回顾 steps 为空。")
        recap: dict[str, Any] = {"title": title, "intro": intro, "steps": steps}
        hook = sanitize_plain_text(entry.get("nextHook"))
        if hook:
            recap["nextHook"] = hook
        cleaned[scid] = recap
    if not cleaned:
        raise BatchValidationError("recaps 输出未包含任何有效章节回顾。")
    return cleaned


def validate_guidebook_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, Mapping):
        raise BatchValidationError("guidebook 输出必须是 JSON 对象。")
    raw_sections = payload.get("sections")
    if not isinstance(raw_sections, list) or not raw_sections:
        raise BatchValidationError("guidebook 缺少非空 sections 数组。")
    sections: list[dict[str, Any]] = []
    seen_sec_ids: set[str] = set()
    for s_idx, sec in enumerate(raw_sections, start=1):
        if not isinstance(sec, Mapping):
            continue
        sec_id = str(sec.get("id") or f"sec_{s_idx}").strip()
        if sec_id in seen_sec_ids:
            sec_id = f"{sec_id}_{s_idx}"
        seen_sec_ids.add(sec_id)
        sec_title = sanitize_plain_text(sec.get("title")) or f"专题 {s_idx}"
        raw_items = sec.get("items")
        if not isinstance(raw_items, list) or not raw_items:
            continue
        items: list[dict[str, Any]] = []
        for it in raw_items:
            if not isinstance(it, Mapping):
                continue
            term = sanitize_plain_text(it.get("term"))
            summary = sanitize_plain_text(it.get("summary"))
            if not term or not summary:
                continue
            obj: dict[str, Any] = {"term": term}
            tag = sanitize_plain_text(it.get("tag"))
            if tag:
                obj["tag"] = tag
            obj["summary"] = summary
            detail = sanitize_plain_text(it.get("detail"))
            if detail:
                obj["detail"] = detail
            items.append(obj)
        if items:
            sections.append({"id": sec_id, "title": sec_title, "items": items})
    if not sections:
        raise BatchValidationError("guidebook 没有任何有效的分组词条。")
    title = sanitize_plain_text(payload.get("title")) or "随书小手账"
    return {"title": title, "sections": sections}


def _build_system_prompt(guide_path: Path | None) -> str:
    base = (
        "你是「伴读」(Read With Me) 的专业书籍伴读编辑，风格像一位博学、风趣、说话接地气的好朋友。"
        "严格输出合法的 UTF-8 JSON，绝对不要输出 Markdown 代码块标记或多余解释；"
        "所有文本字段内严禁出现 **、*、` 等 Markdown 符号，严禁写学术论文腔。"
    )
    if guide_path and guide_path.is_file():
        excerpt = guide_path.read_text(encoding="utf-8")[:3200]
        return f"{base}\n\n以下是伴读解读规范参考：\n{excerpt}"
    return base


def _build_batch_user_prompt(book_title: str, batch_raw: Mapping[str, Any]) -> str:
    h2_ids = [
        f"{b['id']} ({b['text']})"
        for b in batch_raw.get("blocks", [])
        if b.get("type") == "heading"
        and b.get("level") == 2
        and _is_numbered_h2_heading(str(b.get("text", "")))
    ]
    h2_hint = (
        f"本批次必须为以下全部编号小节提供 ≤45 字大白话 roadsign：{', '.join(h2_ids)}。\n"
        if h2_ids
        else "如本批次含 level=2 小节标题，请为之提供 ≤45 字大白话 roadsign。\n"
    )
    return (
        f"请为《{book_title}》批次 {batch_raw.get('batchId')} 生成伴读 JSON。\n"
        f"{h2_hint}"
        "要求：\n"
        "1. 每 300-550 字至少生成 1 条双层夹笺（短古文则每节必配）；\n"
        "2. exactQuote 必须一字不差逐字复制自对应 block.text，同 blockId 内多条批注严禁重叠，startOffset/endOffset 可填 -1；\n"
        "3. layer1Title 为 4-8 字短签（如“三秒人话”“译文排雷”“典故解码”），layer1 用 2-4 句鲜活大白话讲透；\n"
        "4. 至少一半批注提供 layer2Label 与 layer2 延伸故事/背景；\n"
        "5. 输出 JSON 结构：{\"batchId\": \"...\", \"roadsigns\": {\"<blockId>\": \"...\"}, \"annotations\": [...]}\n\n"
        "本批次原文 JSON：\n"
        + json.dumps(batch_raw, ensure_ascii=False)
    )


def _call_with_repair(
    *,
    complete_fn: Callable[[str, str], str],
    system_prompt: str,
    base_user_prompt: str,
    validator: Callable[[Any], Any],
    max_retries: int,
    delay_seconds: float,
    label: str,
) -> Any:
    last_validation_error = ""
    attempts = max(1, max_retries)
    for attempt in range(1, attempts + 1):
        prompt = (
            base_user_prompt
            if not last_validation_error
            else (
                f"{base_user_prompt}\n\n"
                f"【上次输出校验未通过，请修正以下问题后重新输出完整合法 JSON】：{last_validation_error}"
            )
        )
        try:
            raw_reply = complete_fn(system_prompt, prompt)
            cleaned_json_str = strip_json_fences(raw_reply)
            parsed = json.loads(cleaned_json_str)
            return validator(parsed)
        except LLMRequestError as exc:
            if not exc.retryable or attempt >= attempts:
                raise
            if delay_seconds > 0:
                time.sleep(delay_seconds * (2 ** (attempt - 1)))
        except (json.JSONDecodeError, BatchValidationError, ValidationError) as exc:
            last_validation_error = str(exc)
            if attempt >= attempts:
                raise BatchValidationError(
                    f"[{label}] 连续 {attempts} 次尝试均未通过校验：{last_validation_error}"
                ) from exc
            if delay_seconds > 0:
                time.sleep(delay_seconds)
    raise BatchValidationError(f"[{label}] 未能生成有效输出。")


def _collect_raw_batches(raw_dir: Path, book_raw: Mapping[str, Any]) -> list[dict[str, Any]]:
    batches_dir = raw_dir / "batches"
    if batches_dir.is_dir():
        batch_files = sorted(batches_dir.glob("*.json"))
        if batch_files:
            return [json.loads(p.read_text(encoding="utf-8")) for p in batch_files]
    # Fallback when raw/batches does not exist: treat each chapter as one batch
    synthesized: list[dict[str, Any]] = []
    for idx, ch in enumerate(book_raw.get("chapters", []), start=1):
        synthesized.append(
            {
                "batchId": f"batch_{idx:02d}",
                "chapterId": ch["id"],
                "chapterTitle": ch.get("title", f"第 {idx} 章"),
                "blocks": ch.get("blocks", []),
            }
        )
    return synthesized


def _ensure_global_unique_annotation_ids(ann_batches_dir: Path) -> None:
    seen: set[str] = set()
    for batch_file in sorted(ann_batches_dir.glob("*.json")):
        data = json.loads(batch_file.read_text(encoding="utf-8"))
        changed = False
        batch_stem = batch_file.stem
        for idx, ann in enumerate(data.get("annotations", []), start=1):
            aid = str(ann.get("id") or f"ann_{batch_stem}_{idx:02d}")
            if aid in seen:
                aid = f"{aid}_{batch_stem}_{idx}"
                while aid in seen:
                    aid = f"{aid}_x"
                ann["id"] = aid
                changed = True
            seen.add(aid)
        if changed:
            _atomic_write_json(batch_file, data)


def run_auto_annotate(
    *,
    raw_dir: Path | str,
    annotations_dir: Path | str,
    output_rwm: Path | str,
    complete_fn: Callable[[str, str], str],
    epub_path: Path | str | None = None,
    guide_path: Path | str | None = DEFAULT_GUIDE_PATH,
    max_sections_per_batch: int = 5,
    resume: bool = True,
    max_retries: int = 3,
    delay_seconds: float = 0.5,
    skip_recaps: bool = False,
    skip_guidebook: bool = False,
    partial: bool = False,
    log_fn: Callable[[str], None] = print,
) -> dict[str, Any]:
    raw_path = Path(raw_dir)
    ann_path = Path(annotations_dir)
    out_path = Path(output_rwm)
    ann_batches_dir = ann_path / "batches"
    ann_batches_dir.mkdir(parents=True, exist_ok=True)

    if epub_path is not None:
        log_fn(f"[1/4] 提取 EPUB：{epub_path} -> {raw_path}")
        extract_epub(
            epub_path=Path(epub_path),
            out_dir=raw_path,
            max_sections_per_batch=max_sections_per_batch,
        )

    book_raw_file = raw_path / "book_raw.json"
    if not book_raw_file.is_file():
        raise ValidationError(f"找不到 raw/book_raw.json：{book_raw_file}")
    book_raw = json.loads(book_raw_file.read_text(encoding="utf-8"))
    meta = book_raw.get("metadata") or {}
    book_title = str(meta.get("title") or book_raw.get("title") or "未命名图书")
    chapters = list(book_raw.get("chapters") or [])
    raw_batches = _collect_raw_batches(raw_path, book_raw)
    system_prompt = _build_system_prompt(Path(guide_path) if guide_path else None)

    log_fn(f"[2/4] 逐批生成双层夹笺与路标（共 {len(raw_batches)} 批）...")
    for idx, batch_raw in enumerate(raw_batches, start=1):
        batch_id = str(batch_raw.get("batchId") or f"batch_{idx:02d}")
        target_file = ann_batches_dir / f"{batch_id}.json"

        if resume and target_file.is_file():
            try:
                existing = json.loads(target_file.read_text(encoding="utf-8"))
                validate_batch_payload(batch_raw, existing, strict_roadsigns=not partial)
                log_fn(f"  - [{idx}/{len(raw_batches)}] {batch_id} 已完成，断点跳过")
                continue
            except (json.JSONDecodeError, BatchValidationError):
                log_fn(f"  - [{idx}/{len(raw_batches)}] {batch_id} 缓存校验失败，重新生成")

        log_fn(f"  - [{idx}/{len(raw_batches)}] 正在生成 {batch_id} ...")
        validated = _call_with_repair(
            complete_fn=complete_fn,
            system_prompt=system_prompt,
            base_user_prompt=_build_batch_user_prompt(book_title, batch_raw),
            validator=lambda p, br=batch_raw: validate_batch_payload(
                br, p, strict_roadsigns=not partial
            ),
            max_retries=max_retries,
            delay_seconds=delay_seconds,
            label=batch_id,
        )
        _atomic_write_json(target_file, validated)
        if delay_seconds > 0 and idx < len(raw_batches):
            time.sleep(delay_seconds)

    _ensure_global_unique_annotation_ids(ann_batches_dir)

    # Compact book outline for recaps & guidebook prompts
    chapter_digest = [
        {
            "id": ch["id"],
            "title": ch.get("title", ""),
            "sample": "".join(str(b.get("text", "")) for b in ch.get("blocks", []))[:500],
        }
        for ch in chapters
    ]

    if not skip_recaps:
        recaps_file = ann_path / "recaps.json"
        recaps_ready = False
        if resume and recaps_file.is_file():
            try:
                validate_recaps_payload(
                    chapters, json.loads(recaps_file.read_text(encoding="utf-8"))
                )
                recaps_ready = True
                log_fn("[3/4] recaps.json 已完成，断点跳过")
            except (json.JSONDecodeError, BatchValidationError):
                recaps_ready = False

        if not recaps_ready:
            log_fn("[3/4] 正在生成章末茶歇回顾 (recaps.json) ...")
            recap_prompt = (
                f"请为《{book_title}》的每个章节生成章末“中场茶歇回顾” JSON 对象，键为 chapterId。\n"
                "每个章节对象包含：title（轻松回顾标题）、intro（1-2句总结）、"
                "steps（3-4条脉络要点数组）、nextHook（可选，下章引子）。\n"
                "章节概览：\n" + json.dumps(chapter_digest, ensure_ascii=False)
            )
            recaps_clean = _call_with_repair(
                complete_fn=complete_fn,
                system_prompt=system_prompt,
                base_user_prompt=recap_prompt,
                validator=lambda p: validate_recaps_payload(chapters, p),
                max_retries=max_retries,
                delay_seconds=delay_seconds,
                label="recaps.json",
            )
            _atomic_write_json(recaps_file, recaps_clean)

    if not skip_guidebook:
        guidebook_file = ann_path / "guidebook.json"
        gb_ready = False
        if resume and guidebook_file.is_file():
            try:
                validate_guidebook_payload(
                    json.loads(guidebook_file.read_text(encoding="utf-8"))
                )
                gb_ready = True
                log_fn("[3/4] guidebook.json 已完成，断点跳过")
            except (json.JSONDecodeError, BatchValidationError):
                gb_ready = False

        if not gb_ready:
            log_fn("[3/4] 正在生成随书小手账 (guidebook.json) ...")
            gb_prompt = (
                f"请为《{book_title}》生成“随书小手账” JSON 对象："
                "{\"title\": \"...\", \"sections\": [{\"id\": \"...\", \"title\": \"...\", "
                "\"items\": [{\"term\": \"...\", \"tag\": \"...\", \"summary\": \"...\", \"detail\": \"...\"}]}]}。\n"
                "建议分 2-3 组（如核心概念、出场人物、高频误读），每组 3-5 条大白话词条。\n"
                "章节概览：\n" + json.dumps(chapter_digest, ensure_ascii=False)
            )
            gb_clean = _call_with_repair(
                complete_fn=complete_fn,
                system_prompt=system_prompt,
                base_user_prompt=gb_prompt,
                validator=validate_guidebook_payload,
                max_retries=max_retries,
                delay_seconds=delay_seconds,
                label="guidebook.json",
            )
            _atomic_write_json(guidebook_file, gb_clean)

    log_fn(f"[4/4] 校验并打包离线伴读包 -> {out_path}")
    summary = validate_and_build_rwm(
        raw_dir=raw_path,
        annotations_dir=ann_path,
        output_rwm=out_path,
        strict_completeness=not partial,
    )
    log_fn(
        f"完成！已生成 {summary['outputPath']}（{summary['chapterCount']} 章，"
        f"{summary['annotationCount']} 条夹笺，{summary['roadsignCount']} 条路标）"
    )
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "One-command automated Bandu (.rwm) companion book builder "
            "(stdlib-only, supports OpenAI-compatible & Gemini REST APIs)."
        )
    )
    src_group = parser.add_mutually_exclusive_group(required=True)
    src_group.add_argument("--epub", help="Input .epub file path (runs extract_epub first)")
    src_group.add_argument("--raw", help="Existing extracted raw/ directory path")

    parser.add_argument(
        "--work-dir",
        help="Working directory for raw/ and annotations/ (default: work/<out-stem>)",
    )
    parser.add_argument("--out", required=True, help="Output .rwm file path")
    parser.add_argument(
        "--provider",
        choices=("openai", "gemini"),
        default="openai",
        help="LLM API provider protocol (default: openai; also works with DeepSeek/Kimi/Qwen/Ollama)",
    )
    parser.add_argument("--base-url", help="Custom API base URL")
    parser.add_argument("--model", help="Model name (default: gpt-4o-mini or gemini-2.5-flash)")
    parser.add_argument(
        "--api-key-env",
        help="Environment variable name storing the API key (default: OPENAI_API_KEY or GEMINI_API_KEY)",
    )
    parser.add_argument(
        "--guide",
        default=str(DEFAULT_GUIDE_PATH),
        help="Optional commentary style guide Markdown path",
    )
    parser.add_argument("--temperature", type=float, default=0.6)
    parser.add_argument("--timeout", type=int, default=120)
    parser.add_argument("--max-sections-per-batch", type=int, default=5)
    parser.add_argument("--max-retries", type=int, default=3)
    parser.add_argument("--delay", type=float, default=0.5)
    parser.add_argument(
        "--no-resume",
        action="store_true",
        help="Ignore existing completed batches/recaps/guidebook and regenerate everything",
    )
    parser.add_argument("--skip-recaps", action="store_true")
    parser.add_argument("--skip-guidebook", action="store_true")
    parser.add_argument(
        "--partial",
        action="store_true",
        help="Pass --partial to build_rwm (skip full-book completeness gates)",
    )
    args = parser.parse_args(argv)

    out_path = Path(args.out)
    work_dir = Path(args.work_dir) if args.work_dir else Path("work") / out_path.stem
    raw_dir = Path(args.raw) if args.raw else work_dir / "raw"
    annotations_dir = work_dir / "annotations"

    if args.provider == "openai":
        base_url = args.base_url or DEFAULT_OPENAI_BASE_URL
        model = args.model or DEFAULT_OPENAI_MODEL
        key_env = args.api_key_env or DEFAULT_OPENAI_API_KEY_ENV
    else:
        base_url = args.base_url or DEFAULT_GEMINI_BASE_URL
        model = args.model or DEFAULT_GEMINI_MODEL
        key_env = args.api_key_env or DEFAULT_GEMINI_API_KEY_ENV

    api_key = os.environ.get(key_env, "").strip()
    if not api_key and not is_loopback_base_url(base_url):
        print(
            f"错误：未检测到环境变量 {key_env}。请先设置 API Key，例如：\n"
            f"  PowerShell: $env:{key_env} = 'your-key'\n"
            f"  Bash/Zsh:   export {key_env}='your-key'",
            file=sys.stderr,
        )
        return 2

    completer = make_http_completer(
        provider=args.provider,
        base_url=base_url,
        model=model,
        api_key=api_key,
        temperature=args.temperature,
        timeout=args.timeout,
    )
    run_auto_annotate(
        raw_dir=raw_dir,
        annotations_dir=annotations_dir,
        output_rwm=out_path,
        complete_fn=completer,
        epub_path=Path(args.epub) if args.epub else None,
        guide_path=Path(args.guide) if args.guide else None,
        max_sections_per_batch=args.max_sections_per_batch,
        resume=not args.no_resume,
        max_retries=args.max_retries,
        delay_seconds=args.delay,
        skip_recaps=args.skip_recaps,
        skip_guidebook=args.skip_guidebook,
        partial=args.partial,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
