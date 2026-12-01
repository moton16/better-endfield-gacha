# 那么，一切从这里开始吧。
### 如有 commit 变更，请同步在此说明更新。非必要可以**不读**该文件，阅读 [DEVELOPER.md](../DEVELOPER.md) 即可。只在你需要补充内容以及遇到困难要溯源时进行查证使用。否则就太占上下文了。
### 请在每次 commit 的开头标注 commit 提交的用户名（GitHub 用户名），时间，若 commit 为 AI 直接提交的，请一并输出 Agent 与模型底模（如你的系统提示词有明确告诉你你是什么模型，没有则不需要）的名字。
#### 如：`moton16,2026-9-13,Codex,GPT-6-Astra`
### 💡 组织说明：同一次任务/同一 Agent 连续提交的多个 commit 已按工作批次（如 `[C0–C7]`）合并整理，并提供了清晰的「涵盖提交」与「代码改动概况」；独立提交（如架构审查报告、重大发版节点、独立专项缺陷修复）继续单独成项，以兼顾溯源精度与阅读效率。
### ⚠️ 必须注意文档分工：面向普通用户的日常更新在根目录 [CHANGELOG.md](../../CHANGELOG.md)，必须用大白话只讲功能增减与体验，绝不允许写技术细节；所有的代码逻辑、实现细节与技术变更流水必须且只能写在本文档（`docs/dev_changelog/`）与 [DEVELOPER.md](../DEVELOPER.md)！

> 历史批次：`v0.1.x` 全周期（M1 至 W5、`0.1.0-rc.1`/`rc.2` 收口批次及 `0.1.0` 正式发版）已归档至 [v0.1.md](v0.1.md)。后续下一版本变更请在下方 `## [Unreleased]` 按批次追加。

---

## [Unreleased]

### [fix-anon-avatar] — 修正匿名模式女管理员默认头像资源路径
> `moton16,2026-12-01,Antigravity,Gemini 4 Hydrogen (High)`
>
> **涵盖提交**：`ab8d870`（`fix(web): use chr_0003_endminf portrait for anonymous avatar`）
>
> **代码改动概况**：
> - `src/web/lib/media.ts`：将 `ANON_AVATAR_KEY` 从工作证道具图 `media/avatars/item_chr_0003_endminf.webp` 修正为干员头像 `media/chars/chr_0003_endminf.webp`。
> - `tests/web-ui.test.tsx`、`docs/DEVELOPER.md`：同步更新匿名头像夹具路径及 §4 文档现态。
> - **验证**：`pnpm typecheck`、`pnpm build`、`pnpm mobile:build` 通过，`tests/web-ui.test.tsx`（13/13）与 `tests/web-build.test.ts`（1/1）通过。

### [readme-preview] — 补充 README 桌面端界面预览示例图
> `moton16,2026-12-01,Antigravity,Gemini 4 Hydrogen (High)`
>
> **涵盖提交**：`4fa55a1`（`docs(readme): add desktop UI preview screenshot`）
>
> **代码改动概况**：
> - `.gitignore`：白名单放行 `docs/assets/**`。
> - `docs/assets/preview-desktop.jpg`、`README.md`：加入脱敏桌面界面预览图（匿名状态「管理员」）并置于「界面预览」章节。

### [ci-dpapi-and-shared-routes] — 修复 ubuntu-latest 发版 CI DPAPI 失败并抽离跨端共享路由层
> `moton16,2026-12-01,Antigravity,Gemini 4 Hydrogen (High)`
>
> **涵盖提交**：`2bc97c8`（`feat(core): extract zero-node shared api routes and media check helpers`）、`d1c0c51`（`refactor,fix(server): adopt core routes and inject vaultCrypto for cross-platform tests`）、`2d1c696`（`refactor(mobile): delegate MobileRouter to shared core routes and fix parity divergences`）
>
> **代码改动概况**：
> - `src/core/routes/{types,jobs,accounts,passport,sync,importexport,update,index}.ts`、`tsconfig.mobile.json`：抽离零 `node:*` 依赖的跨端共享 API 路由编排层（统一 `ApiRouteError`、`JobManager`、`VaultAdapter`/`BackupAdapter`/`UpdateRouteAdapter` 等适配器接口），并在 `src/core/update/media-pure.ts` 抽离 `inferManifestFromAssetPaths` 与 `runMediaCheckCore` 供 `media-sync.ts` 与移动端共用。
> - `src/server/index.ts`、`src/server/jobs.ts`、`src/server/routes/*.ts`、`tests/server.test.ts`：在 `AppDeps` 暴露可选 `vaultCrypto?: SecretCrypto` 透传至 `passport.ts` / `sync.ts` 的 `Vault` 构造，`tests/server.test.ts` 的 `createMemoryApp` 及用例 14/19 注入合成 `SecretCrypto` 解决 `ubuntu-latest` 发版 CI 4 个用例因 `"DPAPI 仅支持 Windows"` 失败的问题；Server 路由层全部改为委托 `core/routes/*` 仅保留 Node/桌面特有薄适配。
> - `src/mobile/router.ts`、`tests/mobile-core.test.ts`：`MobileRouter` 从 50,167 B 收敛至 24,822 B，补齐 4 处已发生的端行为分叉（`records` 分页/排序参数 400 校验、`import` `poolMap` 校验与离愁轩警告、`passport/qr` 非布尔 `save` 400 校验、`backup/restore` 合并恢复 `pools`/`avatars`/`rerunCounts`）并新增回归单测。
> - `docs/DEVELOPER.md`、`docs/dev_changelog/unreleased.md`：同步更新 §2/§4/§6/§7 架构现态与技术流水。
> - **验证**：`pnpm typecheck`、`pnpm build`、`pnpm mobile:build` 通过；`vitest` 局部校验（`server` / `mobile-core` / `web-build` / `vault` / `passport` / `dpapi` / `data-io` / `update-server` / `update-core`）共 9 文件 67 passed | 1 skipped。
