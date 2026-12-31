# 伴读（Read With Me）

> **一件苹果工业风的离线私家书房，一本夹着朋友手写便签的精装电子书阅读器** —— 把深奥经典、难懂译著或任意 EPUB 做成通俗有趣的双层伴读包，配以三态抽拉胡桃木书柜、零穿模 ASMR 抽书与 8 轨离线音景，在手机与折叠屏上沉浸畅读。

![Version](https://img.shields.io/badge/version-v1.3-183630)
![MIT License](https://img.shields.io/badge/license-MIT-2d6a4f)
![Platform](https://img.shields.io/badge/platform-Android%20%7C%20HarmonyOS%20%7C%20Web-3b6e5c)
![Offline First](https://img.shields.io/badge/offline-100%25%20local-c96f3b)
![Foldable Ready](https://img.shields.io/badge/foldable-Mate%20X5%20Dual--Page-1e3a5f)

<p align="center">
  <img src="docs/previews/overview-v13.png" alt="伴读 v1.3 总览：苹果风三态抽拉书房、自由选字复制与双层夹笺、夜航深色阅读" width="100%" />
</p>

*(展示截图使用个人自制《论道德的谱系》伴读包演示实际排版效果；本开源仓库默认内置 **100% 公版典籍——老子《道德经》（王弼通行本全 81 章精读版）**，开箱即可体验全部功能，不分发受版权保护的现代译本正文。)*

---

## 为什么做「伴读」？

读尼采、古籍或大部头译著时，卡壳往往不是不认字，而是**反讽潜台词、省略了交锋靶子的背景、跨章节黑话，以及直译拧巴的长句**。
- 传统电子书的 `[1][2]` 脚注充满论文味，枯燥又跳戏；
- 边看书边切去问 AI，读书的心流瞬间就断了。

「伴读」采用 **电脑端离线深度解析（EPUB → `.rwm` 通用伴读包） + 手机端纯离线精装阅读器** 的解耦架构：
- **手机端 100% 离线、零联网、零 API Key**：安装包仅 **4.46 MB**，导入 `.rwm` 即可随时离线阅读、收听离线白噪音与导出书摘图；
- **换书完全通用**：哲学、古文、小说、历史、科普均适用，所有手账分类、路标、夹笺标签、章末回顾均由 `.rwm` 数据包动态驱动；
- **自带 AI 解读规范**：附带开箱即用的 [📖 通用书籍解读规范与 AI Prompt 指南](docs/COMMENTARY_GUIDE.md)，把规范文件与任意 EPUB 交给任意 AI，即可稳定产出同等水准的伴读包。

---

## 视觉与核心亮点展示（v1.3 全新升级）

### 1. 苹果工业风三态抽拉书房 & 零穿模 ASMR 抽书
告别单调列表，首页以晨雾天光留白、温润宣白墙面与悬浮胡桃木搁板构筑私家书房，支持连续跟手阻尼的**三态上下抽拉**：
- **默认居中态**：上方保留晨雾山水、宋体书名与深松绿续读胶囊；下方宣白抽屉露出第一排带纸页顶边与垂落朱红丝带书签的实体布面竖脊；
- **向上滑（完整藏书柜）**：主卡柔顺收敛为顶部纯白磨砂 Liquid Glass 续读胶囊（附极细进度轨），全屏展开多层悬浮胡桃木藏书墙，按字数体量呈真实书脊厚薄差异，并可一键切换竖脊/紧凑列表；
- **向下滑（在读书详档）**：下方书柜优雅退成底部窄栏，上方浮现 3D 精装书体、极细分割线排布的全书字数/双层夹笺/章节进度，以及**上次停下的那句原文摘录**与快捷入口（**长按任意书脊**也可随时切入该书详档或移出书架）；
- **零穿模几何与四段式 ASMR 抽书过场**：斜靠书采用内侧底角轴心 + `h·sinθ` 精确净空与齐宽梯形纸边彻底杜绝穿模；点击书脊按**「扶正 → 缓缓抽出 → 转向封面 → 柔光翻开」**舒缓进入正文（支持阅读设置开关与 `prefers-reduced-motion` 无障碍适配）。

<p align="center">
  <img src="docs/previews/bookshelf-triptych.png" alt="伴读 v1.3 三态抽拉书房：默认居中、向上滑完整藏书柜、向下滑在读书详档" width="100%" />
</p>

### 2. 苹果控制中心式 8 轨离线音景 & 折叠屏双栏画廊
- **100% 本地 Web Audio 实时合成 8 轨音景**：零联网、零外链、无循环接缝，内置 **5 种自然白噪音**（`檐下细雨`、`山间松风`、`围炉夜读`、`溪水潺潺`、`夏夜虫鸣`）与 **3 种舒缓环境轻音乐**（`竹影清音`、`寺庙颂钵`、`深夜暖雾`）；采用苹果控制中心式磨砂竖柱滑块，支持自由多轨混音、4 组一键意境预设、主播放/暂停记忆、睡眠渐弱定时（15/30/60 分钟）与轻柔 ASMR 纸页拟音，冷启动不抢占手机外部音乐播放焦点。
- **华为 Mate X5 折叠屏双栏画廊**：展开内屏时书房自动切入平衡的双栏画廊（左栏晨雾主卡与可展开详档，右栏多层悬浮胡桃木竖脊书柜），合上外屏无缝回归三态上下抽拉。

<table>
  <tr>
    <td width="35%" align="center">
      <img src="docs/previews/soundscape.png" alt="苹果控制中心式 8 轨离线音景面板" width="100%" /><br/>
      <sub><b>8 轨 100% 离线音景混音器（Liquid Glass 浮层）</b></sub>
    </td>
    <td width="65%" align="center">
      <img src="docs/previews/bookshelf-wide.png" alt="Mate X5 折叠屏展开态双栏画廊书房" width="100%" /><br/>
      <sub><b>Mate X5 宽屏展开态 · 左右双栏画廊书房</b></sub>
    </td>
  </tr>
</table>

### 3. 折叠屏精装双栏阅读 & 字符级精准定位
展开内屏自动切入**左右双栏精装对开排版**，合上外屏无缝回归单栏；采用字符级锚点定位，开合折叠屏、改字号、展开或收起夹笺都不会丢进度或回跳。内置开源 **Noto Serif SC** 衬线字重，纯离线呈现纸书质感。

<p align="center">
  <img src="docs/previews/reader-wide.png" alt="折叠屏宽屏双栏精装排版" width="88%" />
</p>

### 4. 双层「藏书夹笺」与自由选字复制分离
正文不出现任何 `[1][2]` 角标，有解读的句子下仅留一道极淡虚线。点开原句或「全开夹笺」后，夹笺原位展开在句子下方：
- **第一层（表层）**：2–4 句通俗大白话 + 译文/古文误读排雷，零学术黑话；
- **第二层（里层）**：点小按钮按需展开幕后八卦、版本彩蛋或生活类比，原书原注无损收于底部；
- **自由选字复制与书摘卡片彻底分离（v1.3）**：取消长按劫持，正文与夹笺均支持自由拖选任意句子，通过苹果风极简悬浮操作条清晰区分**「复制」**、**「复制原文+解读」**与**「制作书摘卡（仅取选中精准片段）」**（手机触屏自动停靠底部避开系统选词气泡），夹笺顶部也提供独立的复制与书摘按钮。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/previews/selection-copy.png" alt="松青主题：自由选字悬浮条与双层藏书夹笺" width="100%" /><br/>
      <sub><b>松青主题 · 自由选字复制/书摘分流 + 原位双层夹笺</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/previews/reader-night-v13.png" alt="夜航深色模式：护眼暗夜阅读与双层夹笺" width="100%" /><br/>
      <sub><b>夜航主题 · 全屏深色护眼阅读与系统状态栏同步</b></sub>
    </td>
  </tr>
</table>

### 5. 通用随书小手账、目录折角书签与离线山水书摘长图
- **随书导览手账**：像精装书夹带的折页导览卡，按分类检索本书人物、黑话或高频误读（无手账的书自动隐藏入口）；
- **目录与书签**：展示字数与章末茶歇小结标记，书签精确回到原句及对应夹笺展开态；
- **离线山水书摘长图**：三色随心切换，纯离线 Canvas 渲染带避头尾排版的 PNG 卡片直存手机相册（Android 写入 `Pictures/ReadWithMe`）。

<table>
  <tr>
    <td width="33%" align="center">
      <img src="docs/previews/guide.png" alt="通用随书小手账" width="100%" /><br/>
      <sub><b>通用随书小手账（支持分类与搜索）</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="docs/previews/contents.png" alt="全书目录与书签抽屉" width="100%" /><br/>
      <sub><b>全书目录与精准位置书签</b></sub>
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
前往 [GitHub Releases](https://github.com/Lyxia687/read-with-me/releases) 下载最新签名版 `Bandu-v1.3-oss.apk`（仅 4.46 MB，已内置公版老子《道德经》全 81 章精读版），安装即用。

### 方式二：浏览器直接预览体验（无需 Android 环境）
仓库已内置公版《道德经》（全 81 章、110 条双层夹笺、81 条路标、15 词条手账、2 张章末茶歇），两条命令即可在本地浏览器体验完整功能：

```bash
npm --prefix app ci
npm --prefix app run dev
```

### 方式三：给任意 EPUB 制作你自己的 `.rwm` 伴读包（3 步通用流水线）

1. **无损提取与批次切分**：
   ```bash
   python -m tools.extract_epub --epub "path/to/your-book.epub" --out "work/my-book/raw"
   ```
2. **用 AI 按规范生成伴读批注**：
   - 将 [📖 docs/COMMENTARY_GUIDE.md](docs/COMMENTARY_GUIDE.md) 与 [⚙️ docs/NEW_BOOK_WORKFLOW.md](docs/NEW_BOOK_WORKFLOW.md) 连同切分好的 `work/my-book/raw/batches/batch_*.json` 交给任意 AI 助手（文档内附直接可复制的 Prompt 模板）。
3. **确定性校验并打包 `.rwm`**：
   ```bash
   python -m tools.build_rwm --raw "work/my-book/raw" --annotations "work/my-book/annotations" --out "deliverables/my-book.rwm"
   ```
   将产出的 `.rwm` 发到手机，点书房右上角 **「+」** 或在微信里选 **「用其他应用打开 → 伴读」** 即可离线阅读（同名重导自动保留进度与书签）。

---

## 项目结构

```text
.
├── app/                          # Capacitor 6 + React 18 + TypeScript 离线阅读器与 Android 工程
│   ├── src/assets/               # 25KB 离线晨雾氛围底图 hero-atmosphere.jpg
│   ├── src/components/           # BookshelfView, BookSpineShelf, BookDossier, BookOpenTransition,
│   │                             # SoundscapeSheet, SelectionActionBar, ReaderView, TuckedSlip,
│   │                             # GuidebookDrawer, TocBookmarkDrawer, QuoteCardModal
│   ├── src/lib/                  # soundscape(Web Audio), spineGeometry, bookDossierStats, clipboard,
│   │                             # rwmArchive, db(IndexedDB), paginator, readingAnchor, scrollAnchor, quoteCardCanvas
│   ├── public/preloaded/         # 内置公版示例书 tao-te-ching.rwm & 离线 Noto Serif SC 字体
│   └── android/                  # Mate X5 折叠屏无重载配置、微信 .rwm Intent 与 MediaStore 相册写入插件
├── tools/                        # 通用 Python 3.11 EPUB 无损提取器与 .rwm 强校验打包器
├── books/tao-te-ching/           # 开源公版示范项目：老子《道德经》全 81 章原始提取、批注源与 .rwm 成品
├── docs/
│   ├── COMMENTARY_GUIDE.md       # ⭐ 伴读内容创作规范与通用 AI Prompt 指南
│   ├── NEW_BOOK_WORKFLOW.md      # 三步制作新书 .rwm 技术工作流与 JSON Schema
│   └── previews/                 # v1.3 界面实拍预览截图
└── scripts/                      # Windows 便携 JDK 17 / Android SDK 34 配置与签名 APK 一键构建脚本
```

---

## 本地开发、测试与编译 Android APK

环境要求：Node.js 20+、Python 3.11+（`pytest`）。

### 运行全量测试
```bash
# Python 工具链与公版伴读包质量测试
python -m pytest tools/tests -v

# 前端 TypeScript 类型检查、Vitest 单测（80 用例）与生产构建
npx --prefix app tsc -p app/tsconfig.json --noEmit
npm --prefix app test -- --run
npm --prefix app run build
```

### 编译签名版 Android APK（Windows PowerShell）
```powershell
# 1. 首次自动拉取项目级便携 JDK 17 与 Android SDK 34（位于 .build-tools/，不污染系统环境变量）
powershell -ExecutionPolicy Bypass -File scripts/setup_android_sdk.ps1

# 2. 编译、对齐、V1+V2+V3 签名并校验 APK（默认内置公版《道德经》，输出至 deliverables/伴读-v1.3.apk）
powershell -ExecutionPolicy Bypass -File scripts/build_apk.ps1

# 可选：若本地打包个人自用 APK 时希望替换预置书，可传入 -PreloadRwm 参数
powershell -ExecutionPolicy Bypass -File scripts/build_apk.ps1 -PreloadRwm "deliverables/my-book.rwm"
```

> 签名密钥默认生成在本地 `.build-tools/readwithme-release.keystore`（已列入 `.gitignore`），后续覆盖安装请保留同一密钥，切勿提交到公开仓库。

---

## 阅读与书房操作速查

| 场景 | 操作方式 |
| :--- | :--- |
| **三态抽拉书房** | 上下拖动书柜顶部细把手（或点展开/下滑提示），在「完整胡桃木书柜 ↔ 默认居中态 ↔ 在读书详档」间丝滑切换 |
| **抽书阅读与查看详档** | 轻点任意书脊触发 ASMR 抽书进入正文；**长按任意书脊**把该书切进详档查看字数/夹笺/摘句或移出书架；也可切换紧凑列表视图 |
| **8 轨离线音景** | 书房或阅读顶栏点击声波按钮，滑动控制中心式竖柱自由叠加 8 轨白噪音/轻音乐，支持预设、睡眠渐弱定时与纸页拟音开关 |
| **自由选字复制与书摘卡** | 自由拖选正文或夹笺内任意文字，在悬浮操作条里独立选择「复制」「复制原文+解读」或「制作书摘卡」；夹笺右上角亦区分复制与书摘按钮 |
| **展开 / 收起夹笺** | 点击虚线原句或菜单「全开夹笺」进入整章顺滑伴读；点原句、卡片右上角 `×` 或「全收夹笺」返回分页 |
| **切换主题与翻页动效** | 首页右上角或阅读菜单切换「松青」「云白」「夜航」，阅读设置支持调整字号、行距、自动/单栏/双栏/滚动、翻页动效与抽书动效开关 |

---

## 开源许可与版权说明

- 本项目代码与原创伴读批注采用 **[MIT License](LICENSE)** 开源。
- 内置衬线字体 **Noto Serif SC** 遵循 SIL Open Font License 1.1（详见 [app/public/Noto-Serif-SC-OFL.txt](app/public/Noto-Serif-SC-OFL.txt)）。
- 仓库内置示例书《道德经》（王弼通行本）原文属公版古籍；使用工具链制作其他图书的 `.rwm` 包时，请仅针对您拥有合法使用权的电子书文件在本地制作与个人阅读，切勿公开发布受版权保护的原书正文。
