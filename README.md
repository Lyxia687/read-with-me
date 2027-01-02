<p align="right">
  <strong>简体中文</strong> | <a href="README_EN.md">English</a>
</p>

# 伴读（Read With Me）

> **一件苹果工业风的离线私家书房，一本夹着朋友手写便签的精装电子书阅读器** —— 把深奥经典、难懂译著或任意 EPUB 做成通俗有趣的双层伴读包，配以三态抽拉胡桃木书柜、零穿模 ASMR 抽书、8 轨立体声离线音景、四色划线批注与 Markdown 导出、全书离线检索、普通 EPUB 直读及本地数据备份，全平台纯离线畅读。

![Version](https://img.shields.io/badge/version-v1.5-183630)
![MIT License](https://img.shields.io/badge/license-MIT-2d6a4f)
![Platform](https://img.shields.io/badge/platform-Android%20%7C%20HarmonyOS%20%7C%20iOS%20%7C%20Web-3b6e5c)
![Offline First](https://img.shields.io/badge/offline-100%25%20local-c96f3b)
![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-0f766e)

> 🚀 **免安装 2 秒在线体验（支持 iPhone / iPad Safari「添加到主屏幕」离线使用）：**
> 👉 **[https://lyxia687.github.io/read-with-me/](https://lyxia687.github.io/read-with-me/)**
> *(开箱自带 3 部公版典籍精读本：老子《道德经》、庄子《逍遥游》、王国维《人间词话精选》；欢迎在 [GitHub Discussions](https://github.com/Lyxia687/read-with-me/discussions) 分享和交流公版 `.rwm` 伴读包！)*

<p align="center">
  <img src="docs/previews/overview-v14.png" alt="伴读总览：苹果风三态抽拉书房、个人划线与双层夹笺、夜航深色阅读" width="100%" />
</p>

*(展示截图使用个人自制《论道德的谱系》伴读包演示实际排版效果；本开源仓库默认内置 **3 部 100% 公版古典精读本**，开箱即满架畅读，不分发受版权保护的现代译本正文。)*

---

## 为什么做「伴读」？

读尼采、古籍或大部头译著时，卡壳往往不是不认字，而是**反讽潜台词、省略了交锋靶子的背景、跨章节黑话，以及直译拧巴的长句**。
- 传统电子书的 `[1][2]` 脚注充满论文味，枯燥又跳戏；
- 边看书边切去问 AI，读书的心流瞬间就断了。

「伴读」采用 **电脑端深度解析（EPUB → `.rwm` 通用伴读包） + 全平台纯离线精装阅读器** 的解耦架构：
- **阅读端 100% 离线、零联网、零 API Key**：Android 签名包仅 ~4.6 MB，iOS 同时提供**零门槛离线 PWA** 与**原生 `.ipa`**；内置 3 部公版典籍，也支持**直接导入普通 `.epub` 离线阅读**及**一键 JSON 本地备份恢复**；
- **换书通用 + 可视化建书工坊（v1.5 新增）**：不懂命令行也能运行 `python -m tools.studio_web` 打开本机可视化网页，拖拽任意 EPUB + 填入自己的模型 API Key，一键生成 `.rwm`（极客亦可使用命令行 `tools/auto_annotate.py`）；
- **自带 AI 解读规范**：附带开箱即用的 [📖 通用书籍解读规范与 AI Prompt 指南](docs/COMMENTARY_GUIDE.md)，把规范文件与任意 EPUB 交给任意 AI，即可稳定产出同等水准的伴读包。

---

## 动态实机交互预览

<p align="center">
  <img src="docs/previews/bandu-v14-demo.gif" alt="伴读动态演示：三态抽拉书房、ASMR 抽书翻开、个人划线与双层夹笺、全书离线检索" width="340" />
  <br/>
  <sub><b>真实交互录屏：默认居中态 → 完整胡桃木书柜 → ASMR 3D 抽书翻开 → 个人划线 & 双层夹笺 → 离线全书检索</b></sub>
</p>

---

## 视觉与核心亮点展示

### 1. 个人四色划线、页边批注、离线全书检索与本地数据备份
除了 AI 伴读夹笺，「伴读」也是一座属于你自己的**离线共读笔记本**：
- **自由选字 6 键协同**：正文拖选文字即可一键选择**「复制」**、**「含解读」**、**「划线」**、**「记一笔」**或**「书摘卡」**；窄屏自动底部居中停靠，避开系统选词气泡；
- **四色雅致墨色 & 零干扰页边墨点**：提供**朱砂 / 琥珀 / 青玉 / 墨灰**四种温润墨色，与 AI 夹笺无损叠加共存；点击高亮或句末墨点即可弹出磨砂批注卡片写下灵感；
- **100% 离线全书检索**：阅读顶栏点放大镜或按 `Ctrl/Cmd + F`，毫秒级瞬时检索全书**原文、AI 夹笺与个人笔记**，支持分类筛选并一键精准跳回原句或展开对应夹笺；
- **笔记总览 & 一键 Markdown 导出**：目录抽屉第三栏**「笔记」**按章节汇总个人划线与批注，支持一键复制或系统分享导出 `.md` 文件，无缝接轨 Obsidian / Notion / 思源笔记；
- **本地全库 JSON 备份与无损恢复（v1.5 新增）**：藏书柜工具栏一键导出全部阅读进度、书签、四色划线批注、阅读时长与偏好设置，换手机或跨设备随时无损迁回；
- **静默阅读时长陪伴**：不弹打卡弹窗、不打断心流，仅在书本详档里轻声记录「已伴读 X 小时 X 分 · 累计 X 天」。

<p align="center">
  <img src="docs/previews/co-reading-v14.png" alt="伴读共读工作室：四色个人批注弹窗、100% 离线全书检索、笔记总览与 Markdown 导出" width="100%" />
</p>

### 2. 苹果工业风三态抽拉书房、零穿模 ASMR 抽书 & 普通 EPUB 直读
告别单调列表，首页以晨雾天光留白、温润宣白墙面与悬浮胡桃木搁板构筑私家书房，开箱预置**《道德经》《逍遥游》《人间词话精选》**三部公版精读本，同时支持**直接导入任意未加密普通 `.epub` 电子书**离线畅读：
- **默认居中态**：上方保留晨雾山水、宋体书名与深松绿续读胶囊；下方宣白抽屉露出带纸页顶边与垂落朱红丝带书签的实体布面竖脊；
- **向上滑（完整藏书柜）**：主卡柔顺收敛为顶部纯白磨砂 Liquid Glass 续读胶囊，全屏展开多层悬浮胡桃木藏书墙，按字数体量呈真实书脊厚薄差异，并支持一键切换竖脊/紧凑列表；
- **向下滑（在读书详档）**：浮现 3D 精装书体、全书字数/双层夹笺/阅读时长统计，以及**上次停下的那句原文摘录**与快捷入口（**长按任意书脊**也可随时切入该书详档或移出书架）；
- **零穿模几何与四段式 ASMR 抽书过场**：斜靠书采用内侧底角轴心 + `h·sinθ` 精确净空彻底杜绝穿模；点击书脊按**「扶正 → 缓缓抽出 → 转向封面 → 柔光翻开」**舒缓进入正文。

<p align="center">
  <img src="docs/previews/bookshelf-triptych.png" alt="伴读三态抽拉书房：默认居中、向上滑完整藏书柜、向下滑在读书详档" width="100%" />
</p>

### 3. 苹果控制中心式 8 轨立体声离线音景 & 折叠屏双栏画廊
- **100% 本地 Web Audio 立体声实时合成 8 轨音景**：零联网、零外链、无循环接缝，内置 **5 种自然白噪音**（`檐下细雨`、`山间松风`、`围炉夜读`、`溪水潺潺`、`夏夜虫鸣`）与 **3 种舒缓环境轻音乐**（`竹影清音`、`寺庙颂钵`、`深夜暖雾`）；通过 `StereoPannerNode` 实现左右空间声场定位，戴耳机更具立体包裹感，支持多轨混音、4 组预设、睡眠渐弱定时与纸页拟音。
- **华为 Mate X5 折叠屏 / iPad 双栏画廊**：宽屏展开态书房自动切入平衡的双栏画廊，正文自动切入左右双栏精装对开排版。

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

<p align="center">
  <img src="docs/previews/reader-wide.png" alt="折叠屏宽屏双栏精装排版" width="88%" />
</p>

### 4. 通用随书小手账、目录书签与离线山水书摘长图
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

## 全平台安装与快速体验

### 方式一：iPhone / iPad / 桌面浏览器（推荐零门槛离线 PWA）
直接打开在线版：**[https://lyxia687.github.io/read-with-me/](https://lyxia687.github.io/read-with-me/)**
- **iOS / iPadOS 安装步骤**：用系统自带 **Safari** 打开上方链接 → 点击底部分享按钮（↑）→ 选择 **「添加到主屏幕」**。
- 首次打开后，Service Worker 会自动将界面、中文字体与 3 部公版典籍缓存至本机，此后**开启飞行模式也能全屏 100% 离线阅读与收听音景**，且无需担心自签 7 天过期问题。

### 方式二：iOS 原生 `.ipa` 安装包（适合 TrollStore / AltStore / SideStore / Sideloadly / Xcode）
前往 **[GitHub Releases](https://github.com/Lyxia687/read-with-me/releases)** 下载由 GitHub Actions `macos-15` 编译打包的 **`Bandu-v1.5-ios-unsigned.ipa`**（未签名原包，支持 iOS「文件」App、隔空投送与微信「用其他应用打开 → 伴读」直接导入 `.rwm` 与 `.epub`）。
- 拥有 Apple 开发者账号的开发者亦可在 Mac 上直接打开 `app/ios/App/App.xcworkspace` 一键真机签名安装。

### 方式三：Android / 鸿蒙（HarmonyOS）签名 APK
前往 **[GitHub Releases](https://github.com/Lyxia687/read-with-me/releases)** 下载最新签名版 **`Bandu-v1.5-oss.apk`**（内置 3 部公版精读本；从旧版覆盖安装无损保留全部进度、书签与笔记）。
- **安装提示（Android / 鸿蒙纯净模式）**：本应用为开源项目自签名 APK（未上架商业应用商店），首次安装时系统可能提示「未知来源应用」或「增强防护/纯净模式拦截」。请核对 Release 页面附带的 **SHA-256 校验值**后点击「了解风险 / 继续安装」即可放心使用（本 App 100% 纯离线，不申请通讯录/定位等敏感权限）。

---

## 把任意 EPUB 做成 `.rwm` 伴读包（零第三方 Python 依赖）

### 方案 A：零命令行可视化本地工坊（最推荐普通读者！）
仅需安装 Python 3.11+（无需 `pip install` 任何包），运行一条命令即可在浏览器打开本机拖拽工坊（`127.0.0.1:8765`，API Key 仅留在内存绝不落盘）：

```bash
python -m tools.studio_web
```

拖入任意 `.epub` → 点选预设（DeepSeek / OpenAI / Kimi / Gemini / 本机 Ollama）→ 填入自己的 API Key → 实时看进度并下载成品 `.rwm`！

### 方案 B：一键命令行 `tools/auto_annotate.py`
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

如需由 AI 编程助手或人工分批精修，详见 [⚙️ docs/NEW_BOOK_WORKFLOW.md](docs/NEW_BOOK_WORKFLOW.md) 与 [📖 docs/COMMENTARY_GUIDE.md](docs/COMMENTARY_GUIDE.md)。

---

## 项目结构

```text
.
├── app/                          # Capacitor 6 + React 18 + TypeScript 离线阅读器（Web PWA + Android + iOS）
│   ├── src/components/           # BookshelfView, BookSpineShelf, BookDossier, BookOpenTransition,
│   │                             # SoundscapeSheet, SelectionActionBar, NoteComposerModal, SearchDrawer,
│   │                             # ReaderView, TuckedSlip, GuidebookDrawer, TocBookmarkDrawer, QuoteCardModal
│   ├── src/lib/                  # db(IDB v2), epubImport, backupRestore, pwa, nativeBridge,
│   │                             # bookSearch, notesExport, soundscape(StereoPanner), spineGeometry, paginator
│   ├── public/                   # manifest.webmanifest, sw.js, 多尺寸图标, 3 部公版 .rwm 与离线 Noto Serif SC
│   ├── android/                  # Mate X5 折叠屏配置、微信 .rwm/.epub Intent 与 MediaStore 相册插件
│   └── ios/                      # 原生 Capacitor iOS 工程与 Swift RwmNativePlugin（支持文件/隔空投送导入）
├── tools/                        # 零第三方依赖 Python 3.11 工具链：studio_web, auto_annotate, extract_epub, build_rwm
├── books/                        # 开源公版示范书源与成品：tao-te-ching / xiaoyaoyou / renjian-cihua
├── docs/                         # COMMENTARY_GUIDE.md、NEW_BOOK_WORKFLOW.md 及实机预览/GIF/封面图
└── scripts/                      # Windows 便携 JDK 17 / Android SDK 34 配置与签名 APK 一键构建脚本
```

---

## 本地开发、测试与构建

```bash
# Python 工具链、可视化建书工坊与 3 部公版典籍质量测试
python -m pytest tools/tests -v

# 前端 TypeScript 类型检查、Vitest 单测与生产构建
npm --prefix app ci
npx --prefix app tsc -p app/tsconfig.json --noEmit
npm --prefix app test -- --run
npm --prefix app run build
```

编译签名版 Android APK（Windows PowerShell）：
```powershell
powershell -ExecutionPolicy Bypass -File scripts/setup_android_sdk.ps1
powershell -ExecutionPolicy Bypass -File scripts/build_apk.ps1
```

---

## 开源许可与版权说明

- 本项目代码与原创伴读批注采用标准 **[MIT License](LICENSE)** 开源。
- 内置字体与 3 部公版古典原著声明详见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。
- 使用工具链制作其他图书的 `.rwm` 包时，请仅针对您拥有合法使用权的电子书文件在本地制作与个人阅读，切勿公开发布受版权保护的原书正文。欢迎在 **[GitHub Discussions](https://github.com/Lyxia687/read-with-me/discussions)** 交流与分享 100% 公版典籍伴读包！
