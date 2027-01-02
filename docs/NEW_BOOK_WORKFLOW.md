# 新书 `.rwm` 伴读包制作标准工作流（New Book Workflow）

本指南记录「伴读」(Read With Me) 电脑端通用解析产线的可复用三步工作流。任意标准 EPUB 2/3 图书（哲学、历史、文学、社科、科普等）均无需修改手机端 APK 代码，直接按以下三步生成 `.rwm` 离线伴读包，传入手机一键导入即可阅读。

> 💡 **伴读内容写法与 AI Prompt 模板**：如果你希望把任意新书交给 AI（Gemini / Claude / GPT / 编程 Agent）稳定产出通俗有趣、反论文腔的高水准双层夹笺，请搭配阅读 [伴读通用书籍解读规范与 AI Prompt 指南（COMMENTARY_GUIDE.md）](COMMENTARY_GUIDE.md)。

---

## ⚡ 极速模式：一键自动化伴读建书（`tools.studio_web` 可视化页面 / `tools.auto_annotate` 命令行）

> 🎨 **不会命令行？直接打开本机可视化网页工坊！**
> 仅需 Python 3.11+（零第三方包），运行 `python -m tools.studio_web` 即可在浏览器打开 `http://127.0.0.1:8765`，拖拽 EPUB、选择 DeepSeek / OpenAI / Kimi / Gemini / 本地 Ollama、填入自己的 API Key，即可可视化一键生成并下载 `.rwm`（API Key 仅留在内存，绝不写硬盘）。

如果你偏爱命令行自动化或脚本批处理，仓库内置**零第三方依赖**（仅用 Python 3.11 标准库）的 `tools/auto_annotate.py`，自动串起「EPUB 提取 → 逐批生成双层夹笺/路标/茶歇/小手账 → 失败自动纠偏重试 → 断点续传 → 无损校验打包 `.rwm`」：

```powershell
# 示例 1：使用任意 OpenAI 兼容接口（如 DeepSeek / OpenAI / Kimi / OpenRouter）
$env:OPENAI_API_KEY = "sk-..."
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider openai `
  --base-url "https://api.deepseek.com/v1" `
  --model "deepseek-chat"

# 示例 2：使用 Google Gemini API
$env:GEMINI_API_KEY = "AIza..."
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider gemini `
  --model "gemini-2.5-flash"

# 示例 3：使用本机 Ollama（免 API Key）
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider openai `
  --base-url "http://127.0.0.1:11434/v1" `
  --model "qwen2.5:14b"
```

- **断点续传**：默认开启 `--resume`，中途断网或限流后重新运行同一条命令，会自动跳过已通过校验的批次（如需全部重跑加 `--no-resume`）。
- **严格校验与自愈**：每批输出都会对照原文逐字验证 `exactQuote` 偏移、无重叠区间与路标完整性；若模型偶发格式错误，脚本会自动把报错反馈给模型最多重试 `--max-retries 3` 次。

如果你更希望由 AI 编程助手或人工精雕细琢每一批夹笺，请继续使用下方经典三步手工/半自动流程：

---

## 目录约定

建议在工作区外或临时工作目录按 `<book_slug>/` 组织单本书的构建产物：

```text
work/<book_slug>/
├── raw/                         # 第一步 extract_epub 产物（只读基准）
│   ├── book_raw.json            # 全书无损正文、标题层级、行内样式与原书脚注锚点
│   ├── cover.<ext>              # 自动提取的原书封面（若有）
│   ├── assets/                  # 原书内嵌插图资源（若有）
│   └── batches/
│       ├── batch_01.json        # 自动按小节/字数切分的待精读批次
│       ├── batch_02.json
│       └── ...
├── annotations/                 # 第二步 精读创作产物
│   ├── batches/
│   │   ├── batch_01.json        # 与 raw/batches 对应的路标与双层夹笺
│   │   └── ...
│   ├── recaps.json              # 章末中场茶歇页（可选）
│   └── guidebook.json           # 随书小手账（可选）
└── dist/
    └── <book_slug>.rwm          # 第三步 build_rwm 输出的标准 UTF-8 ZIP 伴读包
```

---

## 第一步：无损结构提取与任务切片（`tools.extract_epub`）

将原始 `.epub` 解包为 100% 无损的段落/标题/题词/插图结构，自动剥离正文中生硬的 `[1][2]` 脚注数字角标并转为精确字符偏移锚定的 `sourceNotes`，同时按小节边界切分为适合逐批精读的 `batch_XX.json`：

```powershell
python -m tools.extract_epub `
  --epub "path\to\book.epub" `
  --out "work\<book_slug>\raw" `
  --max-sections-per-batch 5
```

- **核对要点**：
  - 检查 `raw/book_raw.json` 的 `chapters` 列表顺序、标题、总字数及 `coverFile` 是否符合原书。
  - 原书自带的脚注/尾注已保存在对应段落的 `sourceNotes: [{ noteId, marker, offset, text }]` 中，正文 `text` 不含孤立上标数字。

---

## 第二步：分批精读创作（`annotations/`）

遍历 `raw/batches/batch_XX.json`，按批次精读原文并在 `annotations/` 下产出三类 JSON 文件。

### 2.1 批次路标与双层夹笺：`annotations/batches/batch_XX.json`

```json
{
  "batchId": "batch_01",
  "roadsigns": {
    "ch004-b0002": "先把英国道德心理学家请上台，看看他们怎么把人性讲小了。"
  },
  "annotations": [
    {
      "id": "ann_ch004_01",
      "blockId": "ch004-b0003",
      "startOffset": 0,
      "endOffset": 21,
      "exactQuote": "这些英国心理学家们，他们自己究竟想要什么？",
      "layer1Title": "✨ 三秒人话",
      "layer1": "用两三句鲜活通俗的大白话点破长难句、反讽潜台词或译文拧巴处。",
      "layer2Label": "展开幕后八卦",
      "layer2": "可选的第二层延伸背景、思想交锋靶子或历史典故。"
    }
  ]
}
```

- **`roadsigns`**：键为 `level == 2` 的小节标题 `blockId`（也支持数组写法 `[{"blockId": "...", "roadsign": "..."}]`），每条不超过 60 字。
- **`annotations`**：
  - `exactQuote` 必须一字不差摘自目标 `block.text`；若 `exactQuote` 在该段内唯一出现，`build_rwm` 会自动校准轻微偏移的 `startOffset`/`endOffset`（若同一短语在段内重复出现，则 `startOffset` 必须精确指向目标出现位置）。
  - 同一 `blockId` 内的多条批注区间 `[startOffset, endOffset)` **严禁重叠**。
  - **原书原注自动归并**：无需手工搬运 `raw` 中的 `sourceNotes`（除非希望自定义融合）。若某条伴读夹笺覆盖了原注锚点（或锚点位于夹笺末尾 3 个字符以内），打包器会自动把原注挂入该夹笺的 `sourceNote`；若原注所在句子没有伴读夹笺，打包器会自动为该句生成一条独立的 `📖 原书原注` 夹笺，确保原书脚注 100% 零遗漏。
- **创作红线**：
  - 严禁掉书袋、堆砌外文原词或写成学术论文摘要。
  - 遇到直译拗口或误译处，优先用 `"⚠️ 译文排雷"` 直接说清原意。
  - 长书后半程必须保持同等密度与水准（超过 3,000 字的正文章节平均每 650 字至少 1 条夹笺）。

### 2.2 章末中场茶歇页（可选）：`annotations/recaps.json`

```json
{
  "ch004": {
    "title": "第一章中场茶歇",
    "intro": "用一两句话收束本章核心命题。",
    "steps": [
      "第一步推演脉络……",
      "第二步转折推进……",
      "第三步核心结论……"
    ],
    "nextHook": "下一章悬念引子（可选）"
  }
}
```

### 2.3 随书小手账（可选）：`annotations/guidebook.json`

```json
{
  "title": "人物与黑话小手账",
  "sections": [
    {
      "id": "targets",
      "title": "核心人物 / 交锋靶子",
      "items": [
        {
          "term": "词条名称",
          "tag": "分类短签（可选）",
          "summary": "一句话大白话速览。",
          "detail": "展开后的详细背景说明（可选）。"
        }
      ]
    }
  ]
}
```

> **分批增量自检技巧**：在分批写作过程中，可随时加上 `--partial` 运行打包器校验已完成批次的原文偏移与区间合法性（跳过全书路标覆盖率与密度门禁）：
> ```powershell
> python -m tools.build_rwm --raw "work\<book_slug>\raw" --annotations "work\<book_slug>\annotations" --out "work\<book_slug>\dist\preview.rwm" --partial
> ```

---

## 第三步：确定性全量校验与打包（`tools.build_rwm`）

全书各批次创作完毕后，不带 `--partial` 执行正式构建：

```powershell
python -m tools.build_rwm `
  --raw "work\<book_slug>\raw" `
  --annotations "work\<book_slug>\annotations" `
  --out "work\<book_slug>\dist\<book_slug>.rwm"
```

### 自动化门禁清单（任一项不满足即抛出 `ValidationError` 并拒绝出包）
1. **100% 原文无损一致性**：逐章逐块校验 `built_block.text == raw_block.text`，严禁篡改、删减原文或混入 `[1][2]` 角标。
2. **精确偏移与零重叠**：所有 `exactQuote` 与 `block.text[startOffset:endOffset]` 100% 精确相等，同段夹笺区间零重叠。
3. **100% 原书脚注保留**：`book_raw.json` 中的全部非空 `sourceNotes` 均已并入对应夹笺 `sourceNote` 或独立合成为 `📖 原书原注`。
4. **全书完整性门禁**（默认开启）：所有编号 `h2` 小节（如 `1`、`2`……及 `附注`）均具备 `<= 60` 字的一句话路标；所有超过 3,000 字的章节均满足 `>= 1 条批注 / 650 字` 的最低精读密度。
5. **标准确定性 `.rwm` 归档**：输出标准 UTF-8 ZIP 结构（含 `manifest.json`、`cover.<ext>`、`assets/*`、可选 `guidebook.json` 及 `chapters/chXXX.json`），可直接发到手机通过微信「用其他应用打开 → 伴读」或书架页「导入伴读包」离线阅读。
