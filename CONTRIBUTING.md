# Contributing to 伴读 (Read With Me)

感谢你关注「伴读」！无论是修复 Bug、优化排版与交互、打磨 Web Audio 音景，还是贡献 100% 公版典籍的 `.rwm` 伴读包，都非常欢迎提交 PR 或在 [Discussions](https://github.com/Lyxia687/read-with-me/discussions) 交流。

## 1. 本地开发环境准备

- **Node.js 20+** 与 **Python 3.11+**（需 `pytest`）
- 零额外后端服务，手机端与 Web 端完全纯离线运行：

```bash
# 安装前端依赖
npm --prefix app ci

# 启动浏览器热更新预览
npm --prefix app run dev

# 启动本地可视化伴读建书工坊
python -m tools.studio_web
```

## 2. 提交 PR 前请跑通全量测试

```bash
# Python 工具链与公版典籍质量测试
python -m pytest tools/tests -v

# TypeScript 类型检查、Vitest 单测与生产构建
npx --prefix app tsc -p app/tsconfig.json --noEmit
npm --prefix app test -- --run
npm --prefix app run build
```

## 3. 贡献 100% 公版典籍 `.rwm` 伴读包指南

如果你想为社区贡献新的公版典籍（如《孙子兵法》《浮生六记》《世说新语》《沉思录》公版译本等）：
1. **版权硬红线**：原文必须是明确进入公版领域的古籍或公版译本，**严禁提交任何受版权保护的现代作品或现代译本正文**。
2. **遵循伴读文风**：请阅读 [docs/COMMENTARY_GUIDE.md](docs/COMMENTARY_GUIDE.md)——拒绝论文腔与原始 Markdown 符号（`*` / `` ` ``），用 2–4 句鲜活大白话讲透，并保持 ≥ 50% 双层夹笺覆盖率。
3. **通过强校验门禁**：确保 `python -m tools.build_rwm` 在默认严格模式下 0 错误通过，并在 `tools/tests/` 中添加无损校验与重建一致性测试。

## 4. 行为准则与版权声明

- 提交代码即表示同意以本仓库 [MIT License](LICENSE) 开源。
- 切勿在提交中包含个人 API Key、签名密钥（`.keystore`）、本地路径或受版权保护的第三方书籍文件。
