from __future__ import annotations

import argparse
import base64
import http.server
import json
import re
import secrets
import shutil
import socketserver
import tempfile
import threading
import time
import urllib.parse
import uuid
import webbrowser
from pathlib import Path
from typing import Any, Callable

from tools.auto_annotate import (
    DEFAULT_GEMINI_BASE_URL,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_OPENAI_BASE_URL,
    DEFAULT_OPENAI_MODEL,
    is_loopback_base_url,
    make_http_completer,
    run_auto_annotate,
)

MAX_UPLOAD_JSON_BYTES = 72 * 1024 * 1024  # ~50 MB EPUB after base64 expansion
MAX_EPUB_RAW_BYTES = 50 * 1024 * 1024


STUDIO_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>伴读 · 本地可视化伴读包工坊</title>
<style>
  :root {
    --bg: #f6f3eb; --card: #fffdf8; --ink: #172a24; --muted: #5d6e67;
    --accent: #183630; --accent-soft: #e7f0ec; --border: rgba(24,54,48,0.12);
    --danger: #b43d2c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: radial-gradient(circle at top left, #faf7ef, #ece7dc);
    color: var(--ink); min-height: 100vh; padding: 28px 16px 48px;
  }
  .wrap { max-width: 720px; margin: 0 auto; }
  header { margin-bottom: 22px; }
  h1 { margin: 0 0 6px; font-size: 26px; font-weight: 700; letter-spacing: 0.04em; color: var(--accent); }
  .sub { margin: 0; font-size: 14px; color: var(--muted); line-height: 1.6; }
  .card {
    background: var(--card); border: 1px solid var(--border); border-radius: 20px;
    padding: 22px; box-shadow: 0 18px 40px -22px rgba(18,38,32,0.25); margin-bottom: 16px;
  }
  .drop {
    border: 1.5px dashed rgba(24,54,48,0.28); border-radius: 16px; padding: 28px 16px;
    text-align: center; background: #fbf9f3; cursor: pointer; transition: all 160ms ease;
  }
  .drop.is-over, .drop:hover { border-color: var(--accent); background: var(--accent-soft); }
  .drop strong { display: block; font-size: 15px; margin-bottom: 4px; }
  .drop span { font-size: 13px; color: var(--muted); }
  .presets { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 16px; }
  .chip {
    border: 1px solid var(--border); background: #fff; color: var(--ink);
    padding: 6px 12px; border-radius: 999px; font-size: 12.5px; cursor: pointer;
  }
  .chip.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 580px) { .grid { grid-template-columns: 1fr; } }
  label { display: block; font-size: 12.5px; color: var(--muted); margin-bottom: 5px; }
  input, select {
    width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
    background: #fff; font-size: 13.5px; color: var(--ink);
  }
  .row { margin-top: 12px; }
  .check-row { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 13px; color: var(--muted); }
  .check-row input { width: auto; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    border: 0; border-radius: 999px; padding: 11px 22px; font-size: 14px; font-weight: 600;
    cursor: pointer; text-decoration: none;
  }
  .btn-primary { background: var(--accent); color: #fff; width: 100%; margin-top: 16px; }
  .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn-dl { background: #26604e; color: #fff; margin-top: 12px; }
  .log {
    background: #14221e; color: #d8e7e1; border-radius: 14px; padding: 14px;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px;
    line-height: 1.6; max-height: 260px; overflow: auto; white-space: pre-wrap;
  }
  .err { color: var(--danger); font-size: 13px; margin-top: 10px; }
  .hint { font-size: 12px; color: var(--muted); margin-top: 10px; line-height: 1.5; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>伴读 · 伴读包可视化制作工坊</h1>
    <p class="sub">100% 运行在你的本机（127.0.0.1）：拖入任意标准 EPUB，填入自己的模型 API Key，一键生成带双层夹笺、路标、手账与茶歇的离线 <code>.rwm</code> 伴读包。</p>
  </header>

  <section class="card">
    <div class="drop" id="dropzone">
      <strong id="fileLabel">点击选择或拖拽 .epub 电子书到这里</strong>
      <span>最大支持 50 MB，API Key 仅留在内存，绝不写入硬盘或上传第三方</span>
      <input type="file" id="fileInput" accept=".epub,application/epub+zip" style="display:none" />
    </div>

    <div class="presets" id="presets">
      <button type="button" class="chip active" data-preset="deepseek">DeepSeek</button>
      <button type="button" class="chip" data-preset="openai">OpenAI</button>
      <button type="button" class="chip" data-preset="kimi">Kimi / Moonshot</button>
      <button type="button" class="chip" data-preset="gemini">Google Gemini</button>
      <button type="button" class="chip" data-preset="ollama">本机 Ollama（免 Key）</button>
    </div>

    <div class="grid">
      <div>
        <label for="provider">协议类型</label>
        <select id="provider">
          <option value="openai">OpenAI 兼容接口</option>
          <option value="gemini">Google Gemini REST</option>
        </select>
      </div>
      <div>
        <label for="model">模型名称</label>
        <input id="model" value="deepseek-chat" />
      </div>
    </div>

    <div class="row">
      <label for="baseUrl">接口地址 (Base URL)</label>
      <input id="baseUrl" value="https://api.deepseek.com/v1" />
    </div>

    <div class="row">
      <label for="apiKey">API Key（本机 Ollama 可留空）</label>
      <input id="apiKey" type="password" placeholder="sk-... 或 AIza..." autocomplete="off" />
    </div>

    <label class="check-row">
      <input type="checkbox" id="partial" />
      <span>宽松校验模式（跳过长章节最低密度门禁，适合快速试跑）</span>
    </label>

    <button type="button" class="btn btn-primary" id="startBtn">开始制作 .rwm 伴读包</button>
    <div class="err" id="errBox"></div>
    <p class="hint">制作完成后点击下方按钮下载 <code>.rwm</code>，发到手机微信选择「用其他应用打开 → 伴读」或直接拖入网页版「伴读」即可离线阅读。</p>
  </section>

  <section class="card" id="statusCard" style="display:none">
    <strong id="statusTitle">正在构建…</strong>
    <div class="log" id="logBox" style="margin-top:10px"></div>
    <a class="btn btn-dl" id="downloadLink" style="display:none">下载制作完成的 .rwm 伴读包</a>
  </section>
</div>

<script>
const STUDIO_TOKEN = '__STUDIO_TOKEN__';
const PRESETS = {
  deepseek: { provider: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  openai:   { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  kimi:     { provider: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  gemini:   { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
  ollama:   { provider: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' }
};

let selectedFile = null;
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const fileLabel = document.getElementById('fileLabel');
const errBox = document.getElementById('errBox');
const startBtn = document.getElementById('startBtn');
const statusCard = document.getElementById('statusCard');
const statusTitle = document.getElementById('statusTitle');
const logBox = document.getElementById('logBox');
const downloadLink = document.getElementById('downloadLink');

document.querySelectorAll('#presets .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#presets .chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const p = PRESETS[btn.dataset.preset];
    document.getElementById('provider').value = p.provider;
    document.getElementById('baseUrl').value = p.baseUrl;
    document.getElementById('model').value = p.model;
  });
});

function acceptFile(file) {
  if (!file) return;
  selectedFile = file;
  fileLabel.textContent = '已选择：' + file.name + ' (' + (file.size / 1024 / 1024).toFixed(2) + ' MB)';
  errBox.textContent = '';
}
dropzone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => acceptFile(e.target.files[0]));
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('is-over'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault(); dropzone.classList.remove('is-over');
  acceptFile(e.dataTransfer.files[0]);
});

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

startBtn.addEventListener('click', async () => {
  errBox.textContent = '';
  if (!selectedFile) { errBox.textContent = '请先选择一个 .epub 文件。'; return; }
  startBtn.disabled = true;
  downloadLink.style.display = 'none';
  try {
    const epubBase64 = await readBase64(selectedFile);
    const resp = await fetch('/api/jobs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Studio-Token': STUDIO_TOKEN
      },
      body: JSON.stringify({
        filename: selectedFile.name,
        epubBase64,
        provider: document.getElementById('provider').value,
        baseUrl: document.getElementById('baseUrl').value.trim(),
        model: document.getElementById('model').value.trim(),
        apiKey: document.getElementById('apiKey').value.trim(),
        partial: document.getElementById('partial').checked
      })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || '提交任务失败');
    statusCard.style.display = 'block';
    statusTitle.textContent = '正在制作《' + selectedFile.name + '》…';
    logBox.textContent = '任务已启动…\\n';
    pollJob(data.id);
  } catch (err) {
    errBox.textContent = err.message || String(err);
    startBtn.disabled = false;
  }
});

async function pollJob(jobId) {
  try {
    const resp = await fetch('/api/jobs/' + encodeURIComponent(jobId));
    const job = await resp.json();
    logBox.textContent = (job.logs || []).join('\\n');
    logBox.scrollTop = logBox.scrollHeight;
    if (job.status === 'done') {
      statusTitle.textContent = '制作完成！共 ' + (job.summary?.annotationCount || 0) + ' 条双层夹笺';
      downloadLink.href = '/api/jobs/' + encodeURIComponent(jobId) + '/download';
      downloadLink.style.display = 'inline-flex';
      startBtn.disabled = false;
      return;
    }
    if (job.status === 'error') {
      statusTitle.textContent = '制作中断';
      errBox.textContent = job.error || '发生未知错误';
      startBtn.disabled = false;
      return;
    }
    setTimeout(() => pollJob(jobId), 800);
  } catch (err) {
    errBox.textContent = '轮询任务状态失败：' + (err.message || err);
    startBtn.disabled = false;
  }
}
</script>
</body>
</html>
"""


def _default_job_runner(
    *,
    epub_path: Path,
    work_dir: Path,
    output_rwm: Path,
    provider: str,
    base_url: str,
    model: str,
    api_key: str,
    partial: bool,
    log_fn: Callable[[str], None],
) -> dict[str, Any]:
    completer = make_http_completer(
        provider=provider,
        base_url=base_url,
        model=model,
        api_key=api_key,
    )
    return run_auto_annotate(
        raw_dir=work_dir / "raw",
        annotations_dir=work_dir / "annotations",
        output_rwm=output_rwm,
        complete_fn=completer,
        epub_path=epub_path,
        resume=True,
        partial=partial,
        log_fn=log_fn,
    )


def _safe_slug(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r'[\\/:*?"<>|\s]+', "_", stem).strip("._")
    return cleaned[:48] or "book"


def _is_valid_llm_base_url(base_url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(base_url)
    except ValueError:
        return False
    scheme = (parsed.scheme or "").lower()
    if scheme == "https" and bool(parsed.hostname):
        return True
    if scheme == "http" and is_loopback_base_url(base_url):
        return True
    return False


def _is_allowed_loopback_host_header(host_header: str, expected_port: int) -> bool:
    if not host_header:
        return True
    try:
        parsed = urllib.parse.urlparse(f"http://{host_header}")
        host = (parsed.hostname or "").lower()
        port = parsed.port
    except ValueError:
        return False
    if host not in {"127.0.0.1", "localhost", "::1"}:
        return False
    return port is None or port == expected_port


class _ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def create_studio_server(
    *,
    host: str = "127.0.0.1",
    port: int = 8765,
    work_root: Path | None = None,
    runner_fn: Callable[..., dict[str, Any]] = _default_job_runner,
) -> http.server.HTTPServer:
    auto_created_root = work_root is None
    root_dir = Path(work_root) if work_root else Path(tempfile.mkdtemp(prefix="bandu-studio-"))
    root_dir.mkdir(parents=True, exist_ok=True)
    csrf_token = secrets.token_urlsafe(32)
    rendered_html = STUDIO_HTML.replace("__STUDIO_TOKEN__", csrf_token).encode("utf-8")
    jobs: dict[str, dict[str, Any]] = {}
    lock = threading.Lock()

    class StudioHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            pass

        def _send_json(self, code: int, payload: Any) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _validate_local_origin(self) -> bool:
            server_port = self.server.server_address[1]
            if not _is_allowed_loopback_host_header(self.headers.get("Host", ""), server_port):
                self._send_json(403, {"error": "拒绝非本机 Host 请求"})
                return False
            origin = (self.headers.get("Origin") or "").strip()
            if origin:
                try:
                    op = urllib.parse.urlparse(origin)
                    ohost = (op.hostname or "").lower()
                    oport = op.port
                except ValueError:
                    self._send_json(403, {"error": "拒绝非法 Origin 请求"})
                    return False
                if op.scheme != "http" or ohost not in {"127.0.0.1", "localhost", "::1"} or oport != server_port:
                    self._send_json(403, {"error": "拒绝跨站 Origin 请求"})
                    return False
            return True

        def do_GET(self) -> None:
            if not self._validate_local_origin():
                return
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path in ("/", "/index.html"):
                body = rendered_html
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
                return

            m_status = re.fullmatch(r"/api/jobs/([a-f0-9-]+)", path)
            if m_status:
                job_id = m_status.group(1)
                with lock:
                    job = jobs.get(job_id)
                    if not job:
                        self._send_json(404, {"error": "任务不存在"})
                        return
                    snapshot = {
                        "id": job["id"],
                        "status": job["status"],
                        "filename": job["filename"],
                        "logs": list(job["logs"]),
                        "error": job["error"],
                        "summary": job["summary"],
                    }
                self._send_json(200, snapshot)
                return

            m_dl = re.fullmatch(r"/api/jobs/([a-f0-9-]+)/download", path)
            if m_dl:
                job_id = m_dl.group(1)
                with lock:
                    job = jobs.get(job_id)
                    out_path: Path | None = job["outputPath"] if job and job["status"] == "done" else None
                    out_name: str = job["downloadName"] if job else "book.rwm"
                if not out_path or not out_path.is_file():
                    self._send_json(404, {"error": "伴读包尚未生成或不存在"})
                    return
                data = out_path.read_bytes()
                encoded_name = urllib.parse.quote(out_name)
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(data)))
                self.send_header(
                    "Content-Disposition",
                    f"attachment; filename=\"book.rwm\"; filename*=UTF-8''{encoded_name}",
                )
                self.end_headers()
                self.wfile.write(data)
                return

            self._send_json(404, {"error": "未找到请求的接口"})

        def do_POST(self) -> None:
            if not self._validate_local_origin():
                return
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/api/jobs":
                self._send_json(404, {"error": "未找到请求的接口"})
                return

            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype != "application/json":
                self._send_json(415, {"error": "仅接受 application/json 请求"})
                return

            req_token = (self.headers.get("X-Studio-Token") or "").strip()
            if not req_token or not secrets.compare_digest(req_token, csrf_token):
                self._send_json(403, {"error": "缺少或无效的本机安全令牌（请刷新页面后重试）"})
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_json(400, {"error": "无效的请求体长度"})
                return
            if length <= 0 or length > MAX_UPLOAD_JSON_BYTES:
                self._send_json(413, {"error": "上传内容为空或超出 50 MB 限制"})
                return

            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                self._send_json(400, {"error": "请求体必须是合法 UTF-8 JSON"})
                return
            if not isinstance(body, dict):
                self._send_json(400, {"error": "请求体必须是 JSON 对象"})
                return

            filename = str(body.get("filename") or "book.epub")
            b64 = str(body.get("epubBase64") or "").strip()
            provider = str(body.get("provider") or "openai").strip().lower()
            if provider not in ("openai", "gemini"):
                self._send_json(400, {"error": "仅支持 openai 或 gemini 协议"})
                return

            base_url = str(
                body.get("baseUrl")
                or (DEFAULT_OPENAI_BASE_URL if provider == "openai" else DEFAULT_GEMINI_BASE_URL)
            ).strip()
            if not _is_valid_llm_base_url(base_url):
                self._send_json(
                    400,
                    {"error": "接口地址不合法：远程接口必须使用 https://，仅本机回环地址允许 http://"},
                )
                return
            model = str(
                body.get("model")
                or (DEFAULT_OPENAI_MODEL if provider == "openai" else DEFAULT_GEMINI_MODEL)
            ).strip()
            api_key = str(body.get("apiKey") or "").strip()
            partial = bool(body.get("partial", False))

            if not api_key and not is_loopback_base_url(base_url):
                self._send_json(400, {"error": "请填写 API Key（仅本机 Ollama/127.0.0.1 可留空）"})
                return

            try:
                epub_bytes = base64.b64decode(b64, validate=True)
            except Exception:
                self._send_json(400, {"error": "EPUB Base64 编码无效"})
                return

            if len(epub_bytes) < 4 or epub_bytes[:2] != b"PK" or len(epub_bytes) > MAX_EPUB_RAW_BYTES:
                self._send_json(400, {"error": "请上传有效的标准 .epub 文件（ZIP 归档，≤50 MB）"})
                return

            job_id = str(uuid.uuid4())
            job_dir = root_dir / job_id
            job_dir.mkdir(parents=True, exist_ok=True)
            slug = _safe_slug(filename)
            epub_path = job_dir / f"{slug}.epub"
            epub_path.write_bytes(epub_bytes)
            output_rwm = job_dir / f"{slug}-伴读版.rwm"

            with lock:
                jobs[job_id] = {
                    "id": job_id,
                    "status": "running",
                    "filename": filename,
                    "logs": [f"已接收《{filename}》（{len(epub_bytes) / 1024:.1f} KB），开始处理…"],
                    "error": None,
                    "summary": None,
                    "outputPath": output_rwm,
                    "downloadName": f"{slug}-伴读版.rwm",
                    "createdAt": time.time(),
                }

            def append_log(msg: str) -> None:
                safe_msg = msg.replace(api_key, "[REDACTED]") if api_key else msg
                with lock:
                    if job_id in jobs:
                        jobs[job_id]["logs"].append(safe_msg)

            def cleanup_intermediates() -> None:
                try:
                    epub_path.unlink(missing_ok=True)
                except OSError:
                    pass
                shutil.rmtree(job_dir / "raw", ignore_errors=True)
                shutil.rmtree(job_dir / "annotations", ignore_errors=True)

            def worker() -> None:
                summary: dict[str, Any] | None = None
                safe_err: str | None = None
                try:
                    summary = runner_fn(
                        epub_path=epub_path,
                        work_dir=job_dir,
                        output_rwm=output_rwm,
                        provider=provider,
                        base_url=base_url,
                        model=model,
                        api_key=api_key,
                        partial=partial,
                        log_fn=append_log,
                    )
                except Exception as exc:
                    safe_err = str(exc).replace(api_key, "[REDACTED]") if api_key else str(exc)
                finally:
                    # Clean up uploaded source EPUB and intermediate work folders BEFORE publishing terminal status
                    cleanup_intermediates()
                    with lock:
                        if safe_err is not None:
                            jobs[job_id]["status"] = "error"
                            jobs[job_id]["error"] = safe_err
                            jobs[job_id]["logs"].append(f"错误：{safe_err}")
                        elif summary is not None:
                            jobs[job_id]["status"] = "done"
                            jobs[job_id]["summary"] = {
                                "chapterCount": summary.get("chapterCount", 0),
                                "annotationCount": summary.get("annotationCount", 0),
                                "roadsignCount": summary.get("roadsignCount", 0),
                            }

            threading.Thread(target=worker, daemon=True).start()
            self._send_json(202, {"id": job_id, "status": "running"})

    server = _ThreadedHTTPServer((host, port), StudioHandler)
    server._bandu_cleanup_root = root_dir if auto_created_root else None  # type: ignore[attr-defined]
    return server


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Launch Bandu's local browser-based EPUB -> .rwm visual workshop (127.0.0.1 only)."
    )
    parser.add_argument("--port", type=int, default=8765, help="Local port (default: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open browser tab")
    args = parser.parse_args(argv)

    server = create_studio_server(host="127.0.0.1", port=args.port)
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}/"
    print(f"伴读本地建书工坊已启动：{url}（按 Ctrl+C 停止）")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已安全关闭伴读本地建书工坊。")
    finally:
        server.server_close()
        cleanup_root = getattr(server, "_bandu_cleanup_root", None)
        if cleanup_root:
            shutil.rmtree(cleanup_root, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
