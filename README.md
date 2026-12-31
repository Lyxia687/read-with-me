# 伴读（Read With Me）

> **一件苹果工业风的离线私家书房，一本夹着朋友手写便签的精装电子书阅读器** —— 把深奥经典、难懂译著或任意 EPUB 做成通俗有趣的双层伴读包，配以三态抽拉胡桃木书柜、零穿模 ASMR 抽书、8 轨立体声离线音景、个人四色划线批注与全书离线检索，在手机与折叠屏上沉浸畅读。

![Version](https://img.shields.io/badge/version-v1.4-183630)
![MIT License](https://img.shields.io/badge/license-MIT-2d6a4f)
![Platform](https://img.shields.io/badge/platform-Android%20%7C%20HarmonyOS%20%7C%20Web-3b6e5c)
![Offline First](https://img.shields.io/badge/offline-100%25%20local-c96f3b)
![Foldable Ready](https://img.shields.io/badge/foldable-Mate%20X5%20Dual--Page-1e3a5f)

<p align="center">
  <img src="docs/previews/overview-v14.png" alt="伴读 v1.4 总览：苹果风三态抽拉书房、个人划线与双层夹笺、夜航深色阅读" width="100%" />
</p>

*(展示截图使用个人自制《论道德的谱系》伴读包演示实际排版效果；本开源仓库默认内置 **3 部 100% 公版古典精读本**——老子《道德经》全 81 章、庄子《逍遥游》全篇、王国维《人间词话精选》十八则，开箱即满架畅读，不分发受版权保护的现代译本正文。)*

---

## 为什么做「伴读」？

读尼采、古籍或大部头译著时，卡壳往往不是不认字，而是**反讽潜台词、省略了交锋靶子的背景、跨章节黑话，以及直译拧巴的长句**。
- 传统电子书的 `[1][2]` 脚注充满论文味，枯燥又跳戏；
- 边看书边切去问 AI，读书的心流瞬间就断了。

「伴读」采用 **电脑端离线深度解析（EPUB → `.rwm` 通用伴读包） + 手机端纯离线精装阅读器** 的解耦架构：
- **手机端 100% 离线、零联网、零 API Key**：安装包仅 **4.53 MB**，开箱自带 3 部公版典籍精读本，导入 `.rwm` 即可离线阅读、四色划线批注、全书检索、收听立体声音景并导出 Markdown 笔记或山水书摘图；
- **换书完全通用 + 一键自动化建书**：哲学、古文、小说、历史、科普均适用；v1.4 内置零第三方依赖的 `tools/auto_annotate.py`（支持 OpenAI / DeepSeek / Kimi / Gemini / 本地 Ollama），一条命令自动完成提取、分批生成双层夹笺、自愈校验与打包；
- **自带 AI 解读规范**：附带开箱即用的 [📖 通用书籍解读规范与 AI Prompt 指南](docs/COMMENTARY_GUIDE.md)，把规范文件与任意 EPUB 交给任意 AI，即可稳定产出同等水准的伴读包。

---

## v1.4 动态实机交互预览

<p align="center">
  <img src="docs/previews/bandu-v14-demo.gif" alt="伴读 v1.4 动态演示：三态抽拉书房、ASMR 抽书翻开、个人划线与双层夹笺、全书离线检索" width="340" />
  <br/>
  <sub><b>真实交互录屏：默认居中态 → 完整胡桃木书柜 → ASMR 3D 抽书翻开 → 个人划线 & 双层夹笺 → 离线全书检索</b></sub>
</p>

---

## 视觉与核心亮点展示（v1.4 全新共读工作室）

### 1. 个人四色划线、页边批注、离线全书检索与 Markdown 导出（v1.4 新增）
除了 AI 伴读夹笺，「伴读」现在也是一座真正属于你自己的**离线共读笔记本**：
- **自由选字 6 键协同**：正文拖选文字即可一键选择**「复制」**、**「含解读」**、**「划线」**、**「记一笔」**或**「书摘卡」**；窄屏自动居中停靠底部，避开系统选词气泡；
- **四色雅致墨色 & 零干扰页边墨点**：提供**朱砂 / 琥珀 / 青玉 / 墨灰**四种温润墨色，与 AI 夹笺无损叠加共存；点击高亮或句末墨点即可弹出磨砂批注卡片写下灵感；
- **100% 离线全书检索**：阅读顶栏点放大镜或按 `Ctrl/Cmd + F`，毫秒级瞬时检索全书**原文、AI 夹笺与个人笔记**，支持分类筛选并一键精准跳回原句或展开对应夹笺；
- **笔记总览 & 一键 Markdown 导出**：目录抽屉新增第三栏**「笔记」**，按章节汇总个人划线与批注，一键复制或通过系统分享导出整本 `.md` 读书笔记，无缝接轨 Obsidian / Notion / 思源笔记；
- **静默阅读时长陪伴**：不弹打卡弹窗、不打断心流，仅在书本详档里轻声记录「已伴读 X 小时 X 分 · 累计 X 天」。

<p align="center">
  <img src="docs/previews/co-reading-v14.png" alt="伴读 v1.4 共读工作室：四色个人批注弹窗、100% 离线全书检索、笔记总览与 Markdown 导出" width="100%" />
</p>

### 2. 苹果工业风三态抽拉书房 & 零穿模 ASMR 抽书
告别单调列表，首页以晨雾天光留白、温润宣白墙面与悬浮胡桃木搁板构筑私家书房，开箱预置**《道德经》《逍遥游》《人间词话精选》**三部公版精读本，支持连续跟手阻尼的**三态上下抽拉**：
- **默认居中态**：上方保留晨雾山水、宋体书名与深松绿续读胶囊；下方宣白抽屉露出带纸页顶边与垂落朱红丝带书签的实体布面竖脊；
- **向上滑（完整藏书柜）**：主卡柔顺收敛为顶部纯白磨砂 Liquid Glass 续读胶囊，全屏展开多层悬浮胡桃木藏书墙，按字数体量呈真实书脊厚薄差异，并支持一键切换竖脊/紧凑列表；
- **向下滑（在读书详档）**：浮现 3D 精装书体、全书字数/双层夹笺/阅读时长统计，以及**上次停下的那句原文摘录**与快捷入口（**长按任意书脊**也可随时切入该书详档或移出书架）；
- **零穿模几何与四段式 ASMR 抽书过场**：斜靠书采用内侧底角轴心 + `h·sinθ` 精确净空彻底杜绝穿模；点击书脊按**「扶正 → 缓缓抽出 → 转向封面 → 柔光翻开」**舒缓进入正文（支持设置开关与 `prefers-reduced-motion` 无障碍适配）。

<p align="center">
  <img src="docs/previews/bookshelf-triptych.png" alt="伴读三态抽拉书房：默认居中、向上滑完整藏书柜、向下滑在读书详档" width="100%" />
</p>

### 3. 苹果控制中心式 8 轨立体声离线音景 & 折叠屏双栏画廊
- **100% 本地 Web Audio 立体声实时合成 8 轨音景（v1.4 升级空间声场）**：零联网、零外链、无循环接缝，内置 **5 种自然白噪音**（`檐下细雨`、`山间松风`、`围炉夜读`、`溪水潺潺`、`夏夜虫鸣`）与 **3 种舒缓环境轻音乐**（`竹影清音`、`寺庙颂钵`、`深夜暖雾`）；v1.4 为各声轨引入 `StereoPannerNode` 左右空间定位（窗边细雨偏左、檐外松风偏右、炉火居中等），戴耳机更具立体包裹感，并支持自由混音、4 组意境预设、睡眠渐弱定时与纸页拟音。
- **华为 Mate X5 折叠屏双栏画廊**：展开内屏时书房自动切入平衡的双栏画廊，合上外屏无缝回归三态上下抽拉。

<table>
  <tr>
    <td width="35%" align="center">
      <img src="docs/previews/soundscape.png" alt="苹果控制中心式 8 轨立体声离线音景面板" width="100%" /><br/>
      <sub><b>8 轨 100% 离线立体声音景混音器（Liquid Glass 浮层）</b></sub>
    </td>
    <td width="65%" align="center">
      <img src="docs/previews/bookshelf-wide.png" alt="Mate X5 折叠屏展开态双栏画廊书房" width="100%" /><br/>
      <sub><b>Mate X5 宽屏展开态 · 左右双栏画廊书房</b></sub>
    </td>
  </tr>
</table>

### 4. 折叠屏精装双栏阅读 & 双层「藏书夹笺」
展开内屏自动切入**左右双栏精装对开排版**，采用字符级锚点定位，开合折叠屏、改字号、展开或收起夹笺均不丢进度。内置开源 **Noto Serif SC** 衬线字重；正文零 `[1][2]` 角标干扰，点开原句即在下方原位展开双层「藏书夹笺」（表层 2–4 句大白话排雷，里层按需展开八卦与彩蛋，原书脚注无损收于底部）。

<p align="center">
  <img src="docs/previews/reader-wide.png" alt="折叠屏宽屏双栏精装排版" width="88%" />
</p>

### 5. 通用随书小手账、目录书签与离线山水书摘长图
<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/previews/guide.png" alt="通用随书小手账" width="100%" /><br/>
      <sub><b>通用随书小手账（支持分类与搜索）</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/previews/contents.png" alt="全书目录与书签抽屉" width="100%" /><br/>
      <sub><b>全书目录、精准书签与笔记总览</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/previews/quote.png" alt="山水书摘 PNG 卡片生成器" width="100%" /><br/>
      <sub><b>离线山水书摘长图导出</b></sub>
    </td>
  </tr>
</table>

---

## 快速体验与使用

### 方式一：直接下载安装 Android / HarmonyOS APK
前往 [GitHub Releases](https://github.com/Lyxia687/read-with-me/releases) 下载最新签名版 `Bandu-v1.4-oss.apk`（仅 4.53 MB，已内置老子《道德经》、庄子《逍遥游》、王国维《人间词话精选》3 部公版精读本），安装即用；从 v1.0–v1.3 覆盖安装自动无损保留全部进度、书签与笔记。

### 方式二：浏览器直接预览体验（无需 Android 环境）
```bash
npm --prefix app ci
npm --prefix app run dev
```

### 方式三：一条命令把任意 EPUB 做成 `.rwm` 伴读包（v1.4 新增 `auto_annotate.py`）

无需安装任何第三方 Python 包（100% Python 3.11 标准库），支持 OpenAI、DeepSeek、Kimi、通义千问、OpenRouter、Google Gemini 及本机 Ollama，内置**原文逐字校验、自愈重试与断点续传**：

```powershell
# 示例 1：OpenAI 兼容接口（DeepSeek / OpenAI / Kimi / OpenRouter）
$env:OPENAI_API_KEY = "sk-..."
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider openai `
  --base-url "https://api.deepseek.com/v1" `
  --model "deepseek-chat"

# 示例 2：Google Gemini API
$env:GEMINI_API_KEY = "AIza..."
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider gemini `
  --model "gemini-2.5-flash"

# 示例 3：本机 Ollama（零费用离线）
python -m tools.auto_annotate `
  --epub "path\to\your-book.epub" `
  --out "deliverables\your-book-伴读版.rwm" `
  --provider openai `
  --base-url "http://127.0.0.1:11434/v1" `
  --model "qwen2.5:14b"
```

如需由 AI 编程助手或人工分批精修，亦可使用经典三步工作流（详见 [⚙️ docs/NEW_BOOK_WORKFLOW.md](docs/NEW_BOOK_WORKFLOW.md) 与 [📖 docs/COMMENTARY_GUIDE.md](docs/COMMENTARY_GUIDE.md)）：
1. `python -m tools.extract_epub --epub "book.epub" --out "work/my-book/raw"`
2. 按 `COMMENTARY_GUIDE.md` 分批撰写 `annotations/batches/*.json`、`guidebook.json` 与 `recaps.json`
3. `python -m tools.build_rwm --raw "work/my-book/raw" --annotations "work/my-book/annotations" --out "deliverables/my-book.rwm"`

将产出的 `.rwm` 发到手机，点书房右上角 **「+」** 或在微信里选 **「用其他应用打开 → 伴读」** 即可离线畅读（同名重导自动保留进度、书签与个人笔记）。

---

## 项目结构

```text
.
├── app/                          # Capacitor 6 + React 18 + TypeScript 离线阅读器与 Android 工程
│   ├── src/assets/               # 25KB 离线晨雾氛围底图 hero-atmosphere.jpg
│   ├── src/components/           # BookshelfView, BookSpineShelf, BookDossier, BookOpenTransition,
│   │                             # SoundscapeSheet, SelectionActionBar, NoteComposerModal, SearchDrawer,
│   │                             # ReaderView, TuckedSlip, GuidebookDrawer, TocBookmarkDrawer, QuoteCardModal
│   ├── src/lib/                  # db(IndexedDB v2), bookSearch, notesExport, soundscape(StereoPanner),
│   │                             # spineGeometry, bookDossierStats, clipboard, rwmArchive, paginator, quoteCardCanvas
│   ├── public/preloaded/         # 内置 3 部公版精读包 (道德经/逍遥游/人间词话) & 离线 Noto Serif SC 字体
│   └── android/                  # Mate X5 折叠屏无重载配置、微信 .rwm Intent 与 MediaStore 相册写入插件
├── tools/                        # 通用 Python 3.11 工具链：extract_epub、auto_annotate、build_rwm
├── books/                        # 开源公版示范书源与成品：tao-te-ching / xiaoyaoyou / renjian-cihua
├── docs/
│   ├── COMMENTARY_GUIDE.md       # ⭐ 伴读内容创作规范与通用 AI Prompt 指南
│   ├── NEW_BOOK_WORKFLOW.md      # 一键自动化建书与三步手工工作流文档
│   └── previews/                 # v1.4 动态交互 GIF 与 2x 界面实拍预览图
└── scripts/                      # Windows 便携 JDK 17 / Android SDK 34 配置与签名 APK 一键构建脚本
```

---

## 本地开发、测试与编译 Android APK

环境要求：Node.js 20+、Python 3.11+（`pytest`）。

### 运行全量测试
```bash
# Python 工具链、自动化建书与 3 部公版典籍质量测试（35 用例）
python -m pytest tools/tests -v

# 前端 TypeScript 类型检查、Vitest 单测（102 用例）与生产构建
npx --prefix app tsc -p app/tsconfig.json --noEmit
npm --prefix app test -- --run
npm --prefix app run build
```

### 编译签名版 Android APK（Windows PowerShell）
```powershell
# 1. 首次自动拉取项目级便携 JDK 17 与 Android SDK 34（位于 .build-tools/，不污染系统环境变量）
powershell -ExecutionPolicy Bypass -File scripts/setup_android_sdk.ps1

# 2. 编译、对齐、V1+V2+V3 签名并逐字节校验 3 部公版预置书（输出至 deliverables/伴读-v1.4.apk）
powershell -ExecutionPolicy Bypass -File scripts/build_apk.ps1

# 可选：个人自用构建替换主预置书（自动备份并在构建后无损还原 app/public/preloaded/）
powershell -ExecutionPolicy Bypass -File scripts/build_apk.ps1 -PreloadRwm "deliverables/my-book.rwm"
# 若希望同时保留《逍遥游》《人间词话》作为同架藏书，附加 -IncludeDefaultClassics 即可
```

> 签名密钥默认生成在本地 `.build-tools/readwithme-release.keystore`（已列入 `.gitignore`），后续覆盖安装请保留同一密钥，切勿提交到公开仓库。

---

## 阅读与书房操作速查

| 场景 | 操作方式 |
| :--- | :--- |
| **三态抽拉书房** | 上下拖动书柜顶部细把手（或点展开/下滑提示），在「完整胡桃木书柜 ↔ 默认居中态 ↔ 在读书详档（含静默伴读时长）」间丝滑切换 |
| **抽书阅读与查看详档** | 轻点任意书脊触发 ASMR 抽书进入正文；**长按任意书脊**把该书切进详档或移出书架；也可切换紧凑列表视图 |
| **个人划线与页边批注** | 拖选正文点击「划线」或「记一笔」，任选朱砂/琥珀/青玉/墨灰四色；轻点高亮或句末墨点随时编辑，在「目录·书签 → 笔记」一键导出 Markdown |
| **100% 离线全书检索** | 点阅读顶栏放大镜或按 `Ctrl/Cmd + F`，按全部/原文/夹笺/笔记瞬时筛选并一键跳回原句 |
| **8 轨立体声离线音景** | 点击声波按钮，滑动控制中心式竖柱自由叠加 8 轨立体声白噪音/轻音乐，支持预设、睡眠渐弱定时与纸页拟音 |
| **自由选字复制与书摘卡** | 拖选文字在操作条里独立选择「复制」「含解读」或「书摘卡」；夹笺右上角亦区分复制与书摘按钮 |
| **切换主题与翻页动效** | 首页右上角或阅读菜单切换「松青」「云白」「夜航」，支持字号、行距、自动/单栏/双栏/滚动、翻页与抽书动效开关 |

---

## 开源许可与版权说明

- 本项目代码与原创伴读批注采用 **[MIT License](LICENSE)** 开源。
- 内置衬线字体 **Noto Serif SC** 遵循 SIL Open Font License 1.1（详见 [app/public/Noto-Serif-SC-OFL.txt](app/public/Noto-Serif-SC-OFL.txt)）。
- 仓库内置 3 部示例典籍（老子《道德经》王弼通行本、庄子《逍遥游》内篇第一、王国维《人间词话》精选十八则）原文均属 100% 公版古籍；使用工具链制作其他图书的 `.rwm` 包时，请仅针对您拥有合法使用权的电子书文件在本地制作与个人阅读，切勿公开发布受版权保护的原书正文。
