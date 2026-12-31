from __future__ import annotations

import json
import zipfile
from pathlib import Path
from typing import Any

import pytest

from tools.auto_annotate import (
    BatchValidationError,
    LLMRequestError,
    build_gemini_request,
    build_openai_request,
    is_loopback_base_url,
    make_http_completer,
    parse_gemini_response,
    parse_openai_response,
    run_auto_annotate,
    strip_json_fences,
    validate_batch_payload,
)


def _sample_raw_book(tmp_path: Path) -> Path:
    raw_dir = tmp_path / "raw"
    batches_dir = raw_dir / "batches"
    batches_dir.mkdir(parents=True, exist_ok=True)

    chapter = {
        "id": "ch001",
        "title": "第一章 开篇",
        "order": 1,
        "charCount": 90,
        "blocks": [
            {"type": "heading", "id": "ch001-b0001", "text": "第一章 开篇", "level": 1},
            {"type": "heading", "id": "ch001-b0002", "text": "1", "level": 2},
            {
                "type": "paragraph",
                "id": "ch001-b0003",
                "text": "未经审视的生活不值得过，但天天只顾着焦虑也不叫审视。",
            },
        ],
    }
    book_raw = {
        "bookId": "rwm-test-auto-01",
        "metadata": {
            "title": "测试小册",
            "subtitle": "",
            "author": "佚名",
            "translator": "",
            "publisher": "测试社",
            "language": "zh",
        },
        "coverFile": None,
        "assets": [],
        "chapters": [chapter],
        "batches": ["batches/batch_01.json"],
    }
    (raw_dir / "book_raw.json").write_text(
        json.dumps(book_raw, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    batch_01 = {
        "batchId": "batch_01",
        "chapterId": "ch001",
        "chapterTitle": "第一章 开篇",
        "blocks": chapter["blocks"],
    }
    (batches_dir / "batch_01.json").write_text(
        json.dumps(batch_01, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return raw_dir


def test_strip_json_fences_handles_fenced_and_prose_wrapped_json() -> None:
    fenced = '```json\n{"batchId": "batch_01", "annotations": []}\n```'
    assert json.loads(strip_json_fences(fenced))["batchId"] == "batch_01"

    wrapped = '好的，以下是整理好的 JSON：\n{"ok": true, "count": 2}\n祝阅读愉快！'
    assert json.loads(strip_json_fences(wrapped)) == {"ok": True, "count": 2}


def test_openai_and_gemini_request_and_response_contracts() -> None:
    oa_req = build_openai_request(
        base_url="https://api.example.com/v1/",
        model="gpt-4o-mini",
        api_key="sk-secret-test",
        system_prompt="sys",
        user_prompt="usr",
        temperature=0.5,
    )
    assert oa_req.full_url == "https://api.example.com/v1/chat/completions"
    assert oa_req.get_header("Authorization") == "Bearer sk-secret-test"
    oa_body = json.loads(oa_req.data.decode("utf-8"))  # type: ignore[union-attr]
    assert oa_body["model"] == "gpt-4o-mini"
    assert oa_body["response_format"] == {"type": "json_object"}
    assert parse_openai_response(
        json.dumps({"choices": [{"message": {"content": '{"hello":"world"}'}}]}).encode("utf-8")
    ) == '{"hello":"world"}'

    gm_req = build_gemini_request(
        base_url="https://generativelanguage.googleapis.com/v1beta",
        model="gemini-2.5-flash",
        api_key="gm-secret-key",
        system_prompt="sys",
        user_prompt="usr",
        temperature=0.4,
    )
    assert gm_req.full_url == (
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    )
    # Key should be sent in header, never leaked in URL query string
    assert "gm-secret-key" not in gm_req.full_url
    assert gm_req.get_header("X-goog-api-key") == "gm-secret-key"
    gm_body = json.loads(gm_req.data.decode("utf-8"))  # type: ignore[union-attr]
    assert gm_body["generationConfig"]["responseMimeType"] == "application/json"
    assert parse_gemini_response(
        json.dumps(
            {"candidates": [{"content": {"parts": [{"text": '{"ok":1}'}]}}]}
        ).encode("utf-8")
    ) == '{"ok":1}'


def test_validate_batch_payload_catches_bad_quotes_overlaps_and_strips_markdown() -> None:
    batch_raw = {
        "batchId": "batch_01",
        "blocks": [
            {"type": "heading", "id": "ch001-b0002", "text": "1", "level": 2},
            {
                "type": "paragraph",
                "id": "ch001-b0003",
                "text": "未经审视的生活不值得过，但天天只顾着焦虑也不叫审视。",
            },
        ],
    }

    # Missing numbered h2 roadsign
    with pytest.raises(BatchValidationError, match="roadsign"):
        validate_batch_payload(batch_raw, {"batchId": "batch_01", "roadsigns": {}, "annotations": []})

    # Non-verbatim exactQuote
    with pytest.raises(BatchValidationError, match="exactQuote"):
        validate_batch_payload(
            batch_raw,
            {
                "batchId": "batch_01",
                "roadsigns": {"ch001-b0002": "一句路标"},
                "annotations": [
                    {
                        "id": "a1",
                        "blockId": "ch001-b0003",
                        "exactQuote": "这句压根不存在",
                        "layer1Title": "三秒人话",
                        "layer1": "解释",
                    }
                ],
            },
        )

    # Valid payload strips accidental markdown ** and ` from commentary fields
    cleaned = validate_batch_payload(
        batch_raw,
        {
            "batchId": "batch_01",
            "roadsigns": {"ch001-b0002": "聊聊**审视**和焦虑的区别"},
            "annotations": [
                {
                    "id": "a1",
                    "blockId": "ch001-b0003",
                    "startOffset": -1,
                    "endOffset": -1,
                    "exactQuote": "未经审视的生活不值得过",
                    "layer1Title": "三秒人话",
                    "layer1": "这是**苏格拉底**的名言，不是让你`内耗`。",
                    "layer2Label": "幕后故事",
                    "layer2": "出自*申辩篇*。",
                }
            ],
        },
    )
    assert "*" not in cleaned["roadsigns"]["ch001-b0002"]
    ann = cleaned["annotations"][0]
    assert ann["startOffset"] == 0 and ann["endOffset"] == len("未经审视的生活不值得过")
    assert "*" not in ann["layer1"] and "`" not in ann["layer1"]
    assert "*" not in ann["layer2"]


def test_run_auto_annotate_retries_repair_resumes_and_builds_valid_rwm(tmp_path: Path) -> None:
    raw_dir = _sample_raw_book(tmp_path)
    ann_dir = tmp_path / "annotations"
    out_rwm = tmp_path / "out.rwm"

    prompts_seen: list[str] = []
    responses = [
        # Attempt 1 for batch_01: invalid JSON -> should trigger repair retry
        "not valid json at all",
        # Attempt 2 for batch_01: valid JSON in markdown fence
        '```json\n'
        + json.dumps(
            {
                "batchId": "batch_01",
                "roadsigns": {"ch001-b0002": "分清清醒审视和无意义焦虑。"},
                "annotations": [
                    {
                        "id": "ann_ch001_01",
                        "blockId": "ch001-b0003",
                        "startOffset": -1,
                        "endOffset": -1,
                        "exactQuote": "未经审视的生活不值得过",
                        "layer1Title": "三秒人话",
                        "layer1": "意思是别稀里糊涂跟着惯性活，偶尔停下来想想自己真正要什么。",
                        "layer2Label": "哲学八卦",
                        "layer2": "苏格拉底在雅典法庭上说出这句话时淡定极了。",
                    }
                ],
            },
            ensure_ascii=False,
        )
        + "\n```",
        # Recaps response
        json.dumps(
            {
                "ch001": {
                    "title": "第一章茶歇",
                    "intro": "开篇先给反思和焦虑划清界限。",
                    "steps": ["区分反思与内耗", "保持清醒选择", "轻装继续前行"],
                    "nextHook": "全书完结！",
                }
            },
            ensure_ascii=False,
        ),
        # Guidebook response
        json.dumps(
            {
                "title": "测试小手账",
                "sections": [
                    {
                        "id": "concepts",
                        "title": "核心概念",
                        "items": [
                            {
                                "term": "审视",
                                "tag": "关键词",
                                "summary": "温和而清醒的自我觉察，而不是自我审判。",
                            }
                        ],
                    }
                ],
            },
            ensure_ascii=False,
        ),
    ]

    def fake_complete(system_prompt: str, user_prompt: str) -> str:
        prompts_seen.append(user_prompt)
        return responses.pop(0)

    summary = run_auto_annotate(
        raw_dir=raw_dir,
        annotations_dir=ann_dir,
        output_rwm=out_rwm,
        complete_fn=fake_complete,
        resume=True,
        max_retries=3,
        delay_seconds=0.0,
    )
    assert summary["annotationCount"] == 1
    assert summary["roadsignCount"] == 1
    assert summary["hasGuidebook"] is True
    assert summary["recapCount"] == 1
    assert out_rwm.is_file()
    # Second prompt should contain the repair feedback from attempt 1
    assert len(prompts_seen) == 4
    assert "上次输出" in prompts_seen[1] or "修正" in prompts_seen[1]

    with zipfile.ZipFile(out_rwm, "r") as zf:
        assert {"manifest.json", "guidebook.json", "chapters/ch001.json"} <= set(zf.namelist())

    # Second run with resume=True should skip ALL LLM calls and still rebuild cleanly
    calls_on_resume: list[Any] = []

    def fail_if_called(s: str, u: str) -> str:
        calls_on_resume.append((s, u))
        raise AssertionError("LLM should not be called when resuming completed artifacts")

    summary2 = run_auto_annotate(
        raw_dir=raw_dir,
        annotations_dir=ann_dir,
        output_rwm=tmp_path / "out_resumed.rwm",
        complete_fn=fail_if_called,
        resume=True,
        max_retries=2,
        delay_seconds=0.0,
    )
    assert calls_on_resume == []
    assert summary2["annotationCount"] == 1


def test_http_401_fails_fast_redacts_key_and_loopback_uses_hostname(tmp_path: Path) -> None:
    import io
    import urllib.error

    # Loopback check must inspect parsed hostname, never substring query/path
    assert is_loopback_base_url("http://localhost:11434/v1") is True
    assert is_loopback_base_url("http://127.0.0.1:8080/v1") is True
    assert is_loopback_base_url("http://[::1]:11434/v1") is True
    assert is_loopback_base_url("https://api.example.com/v1?localhost=1") is False
    assert is_loopback_base_url("https://127.0.0.1.evil.example/v1") is False

    raw_dir = _sample_raw_book(tmp_path)
    calls = 0

    def failing_401_urlopen(req: Any, timeout: int = 120) -> Any:
        nonlocal calls
        calls += 1
        raise urllib.error.HTTPError(
            req.full_url,
            401,
            "Unauthorized",
            hdrs={},  # type: ignore[arg-type]
            fp=io.BytesIO(b'{"error": "Invalid key sk-super-secret-xyz"}'),
        )

    completer = make_http_completer(
        provider="openai",
        base_url="https://api.example.com/v1",
        model="gpt-4o-mini",
        api_key="sk-super-secret-xyz",
        urlopen_fn=failing_401_urlopen,
    )

    with pytest.raises(LLMRequestError) as exc_info:
        run_auto_annotate(
            raw_dir=raw_dir,
            annotations_dir=tmp_path / "annotations",
            output_rwm=tmp_path / "out.rwm",
            complete_fn=completer,
            max_retries=3,
            delay_seconds=0.0,
        )

    # Fatal HTTP 401 must fail fast on attempt 1 and redact the API key
    assert calls == 1
    assert "sk-super-secret-xyz" not in str(exc_info.value)


def test_transient_http_503_retries_without_mutating_user_prompt(tmp_path: Path) -> None:
    import io
    import urllib.error

    raw_dir = _sample_raw_book(tmp_path)
    seen_user_prompts: list[str] = []

    class _FakeResp:
        def __init__(self, body: bytes) -> None:
            self._body = body

        def read(self) -> bytes:
            return self._body

        def __enter__(self) -> "_FakeResp":
            return self

        def __exit__(self, *args: object) -> None:
            return None

    attempt = 0

    def flaky_urlopen(req: Any, timeout: int = 120) -> Any:
        nonlocal attempt
        attempt += 1
        payload = json.loads(req.data.decode("utf-8"))
        seen_user_prompts.append(payload["messages"][1]["content"])
        if attempt == 1:
            raise urllib.error.HTTPError(
                req.full_url,
                503,
                "Service Unavailable",
                hdrs={},  # type: ignore[arg-type]
                fp=io.BytesIO(b"upstream overloaded"),
            )
        valid_batch = json.dumps(
            {
                "batchId": "batch_01",
                "roadsigns": {"ch001-b0002": "一句路标"},
                "annotations": [
                    {
                        "id": "a1",
                        "blockId": "ch001-b0003",
                        "exactQuote": "未经审视的生活不值得过",
                        "layer1Title": "三秒人话",
                        "layer1": "通俗解释。",
                    }
                ],
            },
            ensure_ascii=False,
        )
        return _FakeResp(
            json.dumps({"choices": [{"message": {"content": valid_batch}}]}).encode("utf-8")
        )

    completer = make_http_completer(
        provider="openai",
        base_url="https://api.example.com/v1",
        model="gpt-4o-mini",
        api_key="sk-test",
        urlopen_fn=flaky_urlopen,
    )
    run_auto_annotate(
        raw_dir=raw_dir,
        annotations_dir=tmp_path / "annotations",
        output_rwm=tmp_path / "out.rwm",
        complete_fn=completer,
        max_retries=3,
        delay_seconds=0.0,
        skip_recaps=True,
        skip_guidebook=True,
    )
    assert attempt == 2
    # Transient 503 retry must NOT inject raw HTTP error body into user prompt
    assert seen_user_prompts[0] == seen_user_prompts[1]
    assert "upstream overloaded" not in seen_user_prompts[1]
