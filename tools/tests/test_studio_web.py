from __future__ import annotations

import base64
import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from tools.studio_web import create_studio_server


def test_studio_web_serves_ui_runs_mock_job_hides_api_key_and_downloads_rwm(tmp_path: Path) -> None:
    captured_args: dict[str, Any] = {}

    def fake_runner(
        *,
        epub_path: Path,
        work_dir: Path,
        output_rwm: Path,
        provider: str,
        base_url: str,
        model: str,
        api_key: str,
        partial: bool,
        log_fn: Any,
    ) -> dict[str, Any]:
        captured_args.update(
            {
                "epub_exists": epub_path.is_file(),
                "provider": provider,
                "base_url": base_url,
                "model": model,
                "api_key": api_key,
                "partial": partial,
            }
        )
        log_fn("[1/4] 提取 EPUB 成功")
        log_fn("[4/4] 打包完成")
        output_rwm.parent.mkdir(parents=True, exist_ok=True)
        output_rwm.write_bytes(b"PK\x03\x04fake-rwm-zip-payload")
        return {
            "chapterCount": 2,
            "annotationCount": 14,
            "roadsignCount": 5,
            "outputPath": str(output_rwm),
        }

    server = create_studio_server(host="127.0.0.1", port=0, work_root=tmp_path, runner_fn=fake_runner)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        with urllib.request.urlopen(f"{base}/", timeout=5) as resp:
            html = resp.read().decode("utf-8")
            assert resp.status == 200
            assert "伴读" in html
            assert "auto_annotate" not in html or "EPUB" in html

        # Reject invalid non-ZIP payload cleanly with HTTP 400
        bad_req = urllib.request.Request(
            f"{base}/api/jobs",
            data=json.dumps({"filename": "bad.epub", "epubBase64": base64.b64encode(b"not-a-zip").decode()}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            urllib.request.urlopen(bad_req, timeout=5)
            raise AssertionError("Expected HTTP 400 for non-ZIP EPUB")
        except urllib.error.HTTPError as err:
            assert err.code == 400

        # Submit valid synthetic EPUB job
        payload = {
            "filename": "demo.epub",
            "epubBase64": base64.b64encode(b"PK\x03\x04dummy-epub-bytes").decode("ascii"),
            "provider": "openai",
            "baseUrl": "https://api.deepseek.com/v1",
            "model": "deepseek-chat",
            "apiKey": "sk-top-secret-never-leak",
            "partial": False,
        }
        req = urllib.request.Request(
            f"{base}/api/jobs",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            assert resp.status == 202
            created = json.loads(resp.read().decode("utf-8"))
            job_id = created["id"]

        # Poll until done
        status_payload: dict[str, Any] = {}
        for _ in range(30):
            with urllib.request.urlopen(f"{base}/api/jobs/{job_id}", timeout=5) as resp:
                raw_status = resp.read().decode("utf-8")
                assert "sk-top-secret-never-leak" not in raw_status
                status_payload = json.loads(raw_status)
                if status_payload["status"] in ("done", "error"):
                    break
            time.sleep(0.05)

        assert status_payload["status"] == "done"
        assert status_payload["summary"]["annotationCount"] == 14
        assert any("打包完成" in line for line in status_payload["logs"])
        assert captured_args["epub_exists"] is True
        assert captured_args["provider"] == "openai"

        # Download generated .rwm
        with urllib.request.urlopen(f"{base}/api/jobs/{job_id}/download", timeout=5) as resp:
            assert resp.status == 200
            data = resp.read()
            assert data == b"PK\x03\x04fake-rwm-zip-payload"
    finally:
        server.shutdown()
        server.server_close()
