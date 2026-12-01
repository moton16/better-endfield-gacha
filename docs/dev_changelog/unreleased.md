# 那么，一切从这里开始吧。
### 如有 commit 变更，请同步在此说明更新。非必要可以**不读**该文件，阅读 [DEVELOPER.md](../DEVELOPER.md) 即可。只在你需要补充内容以及遇到困难要溯源时进行查证使用。否则就太占上下文了。
### 请在每次 commit 的开头标注 commit 提交的用户名（GitHub 用户名），时间，若 commit 为 AI 直接提交的，请一并输出 Agent 与模型底模（如你的系统提示词有明确告诉你你是什么模型，没有则不需要）的名字。
#### 如：`moton16,2026-9-13,Codex,GPT-6-Astra`
### 💡 组织说明：同一次任务/同一 Agent 连续提交的多个 commit 已按工作批次（如 `[C0–C7]`）合并整理，并提供了清晰的「涵盖提交」与「代码改动概况」；独立提交（如架构审查报告、重大发版节点、独立专项缺陷修复）继续单独成项，以兼顾溯源精度与阅读效率。
### ⚠️ 必须注意文档分工：面向普通用户的日常更新在根目录 [CHANGELOG.md](../../CHANGELOG.md)，必须用大白话只讲功能增减与体验，绝不允许写技术细节；所有的代码逻辑、实现细节与技术变更流水必须且只能写在本文档（`docs/dev_changelog/`）与 [DEVELOPER.md](../DEVELOPER.md)！

> 历史批次：`v0.1.x` 全周期（M1 至 W5、`0.1.0-rc.1`/`rc.2` 收口批次及 `0.1.0` 正式发版）已归档至 [v0.1.md](v0.1.md)。后续下一版本变更请在下方 `## [Unreleased]` 按批次追加。

---

## [Unreleased]

### [anonymity-and-image-export] — 匿名体验优化、偏好跨重启持久化 & 所见即所得长图/组图导出
> `moton16,2026-12-01,Antigravity,Gemini 4 Hydrogen (High)`
>
> **涵盖提交（按模块拆分为多 commit 原子提交）**：
> 1. `b9db265`（`feat(core): add user prefs storage, time-range analysis, and image export validation`）
>    - 新增 `src/core/prefs.ts`、`src/core/analysis/range.ts`、`src/core/export-image.ts`；更新 `src/core/analysis/{char,index}.ts`、`src/core/storage/{types,store}.ts`、`src/mobile/store.ts`（`meta.ui_prefs` 与 `MobileSnapshot` v1 可选 `prefs` 同构，删号联动清理 `lastAccountKey`）及 `tests/analysis.test.ts`。
> 2. `ce9da77`（`feat(server,mobile): add prefs, analysis range query, and image export routes`）
>    - 新增 `src/server/routes/prefs.ts`（`GET/PUT /api/prefs`）；更新 `src/server/index.ts`、`src/server/routes/{index,analysis,importexport}.ts`、`src/mobile/router.ts`、`src/web/api/types.ts`（支持 `?from=&to=` 时间窗分析与 `POST /api/export/image` PNG 魔数校验落盘）及 `tests/{server,mobile-core}.test.ts`。
> 3. `b80b4ad`（`feat(android,mobile): add chunked image save and multi-image share bridge`）
>    - 更新 `src/mobile/{bridge-types,native-bridge,main}.tsx` 与 `android/app/src/main/java/io/github/betterendfieldgacha/MainActivity.kt`（新增 `saveExportImagePart` 逐张落 `cacheDir/exports/` 与 `shareExportImages` 一次调起 `ACTION_SEND` / `ACTION_SEND_MULTIPLE` + `ClipData`）。
> 4. `4d3fa03`（`feat(web): optimize anonymity UX, sync prefs, and add WYSIWYG image export`）
>    - 新增 `src/web/lib/share-image.ts`（纯原生 Canvas 2D 渲染 + `planExportPages` 分页规划）与 `src/web/components/ExportImageDialog.tsx`；更新 `tsconfig.web.json`、`src/web/{App,api/mock,lib/bar,lib/media,styles/components.css}` 及 `Header.tsx`、`AvatarPickerDialog.tsx`、`DeleteAccountDialog.tsx` 与 `tests/{web-bar,web-ui}.test.tsx`。
> 5. 文档收口 commit（见本批后续 `docs:` 提交）：更新 `docs/DEVELOPER.md`（补充模块化多 commit 规范及 §4 现态）、`docs/dev_changelog/unreleased.md`、`README.md`、`QUICKSTART.md`、`CHANGELOG.md`。

- **根因与关键决策**：
  - **跨重启偏好落盘**：Tauri sidecar 与 `beg serve` 默认 `--port 0` 随机端口导致 Origin 变化、`localStorage` 重启即失，因此将 `privacy` / `lastAccountKey` / `showFiveStar` 下沉至后端 `meta.ui_prefs` 与 `MobileSnapshot.prefs`。前端首屏以 `privacy = true` 并发请求 `/api/prefs` 与 `/api/accounts`，遇到 404/非 401 异常静默降级 `localStorage`，兼容既有测试桩且避免二次跳变。
  - **时间窗重算口径**：在 `analyzeAccountInRange` 中仅先截断晚于 `to` 的记录运行全量核心引擎（保留跨池垫抽 `prevPoolDiff`、真实 `pity`/歪判定与截止 `to` 的 `pending`/`pendingSubHits5`），再按 `[from, to]` 过滤条目重算各池计数、总览与全局评分，空窗同步归零；`bar.ts` 中 `deriveUiCards` / `deriveCostSummary` 在 `global.totalDraws === 0` 时禁止回退旧 `overview`。
  - **包体积与 CSP/OOM 边界**：严守 `dist-web/` `< 200 KB` 非媒体预算，放弃外部截图库改用纯 Canvas 2D 绘制并输出 `data:image/png;base64,...`（规避 CSP 禁 `blob:` 问题）；超 `12000px` 长图自动降 1× DPR；Android 端避开单次大 JSON 传参改走逐张落盘 + `FileProvider` 批量分享。
- **验证**：`pnpm typecheck`、`pnpm build`、`pnpm mobile:build` 通过（`dist-web/` 非媒体体积实测 `199,105` 字节 `< 200 KB`）；局部最小测试 `tests/{analysis,server,mobile-core,web-build,version-guard}.test.ts` 与 `tests/{web-bar,web-client,web-ui}.test.tsx` 全部通过（未运行全量测试；Android Kotlin 桥接未运行 Gradle 编译与真机实测）。
