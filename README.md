# Better Endfield Gacha

[![Version: 0.1.1](https://img.shields.io/badge/Version-0.1.1-blue.svg)](CHANGELOG.md)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/moton16/better-endfield-gacha/actions/workflows/ci.yml/badge.svg)](https://github.com/moton16/better-endfield-gacha/actions/workflows/ci.yml)
[![Android APK](https://github.com/moton16/better-endfield-gacha/actions/workflows/android-apk.yml/badge.svg)](https://github.com/moton16/better-endfield-gacha/actions/workflows/android-apk.yml)

> 《明日方舟：终末地》本地抽卡记录获取、持久化管理与保底分析工具。重点解决 **B 服** 拿不到抽卡链接的痛点，同时兼容官服与国际服；提供 Windows 桌面端、命令行便携版、Android 手机端与跨平台源码运行方式，数据全程只保存在你的本机设备。

> [!NOTE]
> 当前最新正式版本为 **`0.1.1`**：覆盖 **Windows 桌面版（安装版 / 桌面便携包）**、**Windows 命令行便携版**、**Android 手机端（仅路线 B）** 与 **跨平台源码模式**；支持双路线同步（游戏缓存热读复用 + 森空岛扫码 / 应用内网页登录）、六级欧非评分、武器水位进度条与角色池武库配额产出、独立免费十连统计、所见即所得长图/组图导出（含时间窗口重算）、偏好跨重启记忆、当前角色删除与同名账号消歧、多镜像检查更新、免重装热补新图与卡池 UP 规则，以及空库导入与一键合并恢复。

---

## 界面预览

<p align="center">
  <img src="docs/assets/preview-desktop.jpg" alt="Better Endfield Gacha 桌面界面预览（默认匿名模式）" width="380" />
</p>

---

## 核心特性

- **双路线同步，B 服 / 官服 / 国际服都能用**：
  - **路线 A（读取游戏缓存 · 仅 Windows PC）**：无需登录鹰角通行证、不输入任何账号密码、不修改游戏、不抓包、不装证书。在游戏内打开一次「寻访记录」即可读取凭据并拉取全部记录，游戏运行中也可直接同步；有效凭据会在本机加密缓存复用，遇 `40100` 过期时再自动回源重扫或引导刷新。
  - **路线 B（鹰角通行证 · 跨平台 / 免开游戏）**：无需启动游戏客户端即可同步名下全部可用角色。PC 桌面版与命令行支持国服 **森空岛 App 一键扫码登录**，Android 版支持 **应用内直登鹰角通行证**，各端均支持手动输入通行证口令（兼容国际服；B 服玩家须先在鹰角官网绑定 B 服角色；不支持直接输入 B 站账号密码）。
- **全卡池覆盖与精细化保底分析**：覆盖限定、复刻、庆典、基准、新手角色寻访池与武器申领池，统一采用保底水位进度条视图，自动识别小/大保底进度、跨池已垫抽数继承、歪/UP 情况、十连多金提示、同周期五星陪跑与欧非徽章；支持六级欧非评分、角色池武库配额产出统计、独立免费十连统计、角色池横幅与武器头图，并自动排除「寻访情报书」等非抽卡赠品；遇到缺失 UP 信息的新旧卡池，还可通过 `up-map.override.json` 或热更新图鉴补充。
- **突破 90 天限制与多账号独立管理**：官方仅保留近期记录，本工具按渠道与角色维度独立分档持久保存，每次增量补齐新抽卡；支持多账号切换、同渠道同尾号账号自动消歧、按账号自选预设/干员/本地裁剪头像，以及删除当前角色本地数据（删前自动整库备份，并提示超 90 天记录无法重拉）。
- **导入、导出与合并式备份恢复**：支持导出标准 JSON（用于迁移与再导入）与 Excel 可读 CSV 表格至 `data/exports` 文件夹并一键打开目录（Android 端支持调用系统分享保存）；支持本工具格式与**离愁轩导出文件**救援导入（空库也可直接导入并按 UID 自动匹配或新建账号）；支持一键创建数据库快照与**合并恢复**（仅补回缺失记录，绝不覆盖已有官方记录）。
- **所见即所得长图 / 分页组图导出**：支持将当前选中账号与当前卡池分类一键渲染为高清长图或自动分页组图（同步遵循当前匿名遮罩与「展示五星」状态），支持按「全部时间 / 近 30 天 / 近 90 天 / 自定义起止日期」重算区间抽卡统计（先全量定保底再按窗口统计），桌面端直接保存至 `data/exports`，Android 端直接调起系统分享。
- **手动检查更新、国内镜像快捷升级与免重装热补新图**：界面右上角「更新」（或命令行 `beg.cmd update`）支持手动检查新版、切换多个国内 GitHub 加速镜像或自定义 `https://` 代理前缀，经 SHA256 校验与自动备份后一键升级（便携版完整保留 `data` 数据目录，Android 版校验后直接调起系统安装器）；也可不重装软件直接「一键同步新图」（或导入离线 `.zip` 资源包），增量补充最新干员立绘、武器图标、卡池横幅与卡池 UP 规则。
- **隐私默认匿名与偏好记忆**：界面默认开启匿名模式（展示统一称呼「管理员」与内置女管理员头像、隐藏账号 ID、多账号下拉仅显示渠道与稳定序号），终端与日志默认脱敏；隐私开关、展示五星与当前选中账号会在重启后自动恢复，绝不上传任何个人数据。

---

## 各端版本与能力一览

| 使用形态 | 发行产物 / 入口 | 适用系统 | 路线 A（缓存） | 路线 B（通行证） | 本地加密保存会话 | 应用内更新 / 热补新图 |
|---|---|---|---|---|---|---|
| **Windows 桌面安装版** | `*-win-x64-setup.exe` | Windows 10/11 (x64) | 支持 | 扫码 / 口令 | 支持（Windows DPAPI） | 唤起新安装器 / 支持热补 |
| **Windows 桌面便携包** | `*-win-x64-desktop.zip` | Windows 10/11 (x64) | 支持 | 扫码 / 口令 | 支持（Windows DPAPI） | 原位保留 `data` 自更新 / 支持热补 |
| **Windows 命令行便携版** | `*-win-x64.zip` (`beg.cmd`) | Windows 10/11 (x64) | 支持 | 终端二维码 / 口令 | 支持（Windows DPAPI） | 原位保留 `data` 自更新 / 支持热补 |
| **Android 手机端** | `*-android.apk` | Android 7.0+ | 不支持 | 应用内登录 / 口令 | 支持（应用沙盒加密存储） | 校验直装 APK / 支持热补 |
| **源码运行** | `pnpm cli ...` | Windows / macOS / Linux | 仅 Windows | 扫码 / 口令 / 环境变量 | 仅 Windows（DPAPI） | 仅下载校验包 / 支持热补 |

---

## 快速上手

### 方式一：Windows 桌面版（推荐，独立窗口）

1. 在 GitHub Releases 下载以下任一发行包（无需提前安装 Node.js）：
   - **安装版**：`better-endfield-gacha-<版本>-win-x64-setup.exe`（当前用户安装；联网时可自动引导安装 WebView2 运行时）。
   - **桌面便携包**：`better-endfield-gacha-<版本>-win-x64-desktop.zip`——**请先完整解压到普通可写文件夹**（例如 `E:\Games\BetterEndfieldGacha\`），切勿直接在压缩包预览窗口或 `%TEMP%` 系统临时目录中运行，也请避开只读或受系统保护目录。
2. 运行 **Better Endfield Gacha**（便携包双击 `better-endfield-gacha.exe`）：
   - 程序会自动检查目录可写性与 WebView2 运行环境，并在单实例独立窗口中打开本地分析界面。
   - 在界面右上角点击 **「同步」**，选择 **「游戏缓存（零绑定）」**（先在游戏里打开一次「寻访详情 → 寻访记录」）或 **「鹰角通行证」**（点击 **「扫码登录」** 后用森空岛 App 扫码），即可一键拉取并查看保底统计。

### 方式二：Windows 命令行便携版（无需提前安装 Node）

1. 下载便携压缩包 `better-endfield-gacha-<版本>-win-x64.zip`。
2. **解压到普通可写文件夹**（例如 `E:\Games\BetterEndfieldGacha\`）。
3. 进入解压目录，**双击 `beg.cmd`** 自动启动本地服务并打开图形界面窗口；或在终端运行命令行（常用操作举例）：
   - 查看缓存或直接同步：`beg.cmd scan`、`beg.cmd sync`
   - 扫码登录并保存会话，再同步：`beg.cmd login --qr --save`，随后 `beg.cmd sync --passport`（或一次性 `beg.cmd sync --passport --qr`）
   - 检查更新或同步新图：`beg.cmd update`、`beg.cmd update --media`、`beg.cmd update --apply`
   - 导出备份：`beg.cmd export --out backup.json`

### 方式三：Android 手机端（仅路线 B）

适合只有手机或不在电脑旁的玩家，**无需连接电脑**（支持 Android 7.0 及以上）：

1. 在 GitHub Releases（标签为 `android-v*`，或 Actions `android-apk` 产物）下载 `better-endfield-gacha-<版本>-android.apk` 并安装。
2. 打开后点击右上角 **「同步」**，选择服务区后可在 **「登录鹰角通行证」** 与 **「手动输入 hytoken」** 两种方式间并列切换：
   - 点击 **「登录鹰角通行证并同步」** 可在应用内网页完成登录并自动同步（每次打开都会自动清空网页登录态，方便新增或切换多个通行证账号；支持国服、已在 [user.hypergryph.com](https://user.hypergryph.com/) 绑定角色的 B 服账号及国际服）。
   - 支持记录导入导出（导出时自动调起系统分享/保存）与当前角色删除。
3. 点击右上角 **「更新」** 可切换国内加速镜像或自定义代理，支持**免重装一键热更图鉴与卡池 UP 规则**（或导入离线 `.zip` 资源包），并可检查 APK 新版本、SHA256 校验下载并调起系统安装器升级。
4. **重要提示**：手机端数据保存在应用私有沙盒内，**卸载应用会清空本地抽卡记录**；如需长期保存或换机迁移，请定期在「导入/导出」中导出 JSON 并通过系统分享妥善留存。

### 方式四：从源码运行（Windows / macOS / Linux）

需要 **Node.js 22.13 及以上**（推荐 Node.js 24）与 **pnpm**：

```pwsh
pnpm install
pnpm build
pnpm cli serve
```

- **Windows**：路线 A（游戏缓存）与路线 B（通行证 + DPAPI 加密保存）均可用。
- **macOS / Linux**：仅支持路线 B（且因无 Windows DPAPI，不支持 `--save` 持久化通行证会话），可直接使用交互式扫码同步：`pnpm cli sync --passport --qr`，或通过环境变量/标准输入同步，再配合 `pnpm cli serve` 在浏览器查看分析界面。

---

## B 服两种路线怎么选？

| 使用场景 | 推荐路线 | 简要说明 |
|---|---|---|
| 在 Windows 电脑上玩终末地 | **路线 A（游戏缓存）** | 零绑定最省心，首次提取后本机加密复用；若提示 `40100` 过期，在游戏内重新打开一次「寻访记录」或改用扫码即可 |
| 手机端游玩 / 不方便开游戏 | **路线 B（鹰角通行证）** | 须先在 [user.hypergryph.com](https://user.hypergryph.com/) 绑定 B 服角色；手机端使用应用内登录或粘贴 `hytoken`，PC / CLI 可用「扫码登录」或 `--qr` |
| macOS / Linux 等非 Windows 设备 | **路线 B（鹰角通行证）** | 通过源码模式运行 `pnpm cli sync --passport --qr` 或在本地网页端使用扫码/口令同步 |

> 详细操作步骤、扫码登录细节、头像与卡池 UP 覆盖、离愁轩导入步骤及常见报错排查，请查阅 **[快速上手与排障指南](QUICKSTART.md)**。

---

## 命令行（CLI）速查

> 便携版请使用 `beg.cmd <命令>`，源码模式请使用 `pnpm cli <命令>`（以下以 `beg` 代指）。

### 通用选项

- `--data-dir <目录>`：指定数据目录（优先级高于环境变量 `BEG_DATA_DIR` 和默认 `./data`）
- `--cache-dir <目录>`：追加游戏缓存扫描目录（可多次传入）
- `--channel <1|2>`：筛选渠道（`1` 为官服，`2` 为 bilibili 服）
- `--account <accountKey>`：指定目标账号键
- `--show-ids`：在终端明文显示账号标识与昵称（默认脱敏）
- `--json`：以 JSON 格式输出（部分支持命令适用）

### 常用子命令与专有选项

| 命令 | 说明 | 常用选项 |
|---|---|---|
| `beg serve` | 启动本地服务并自动打开图形界面 | `--port <端口>`、`--no-open` |
| `beg scan` | 脱敏列出检测到的缓存目录与可用凭据 | `--cache-dir`、`--json` |
| `beg link` | 构造缓存中的完整抽卡链接（默认仅输出脱敏预览） | `--page <char\|weapon>`、`--channel <1\|2>`、`--copy`、`--show` |
| `beg sync` | 拉取全卡池并增量入库（默认走路线 A 缓存） | `--passport`（切换路线 B）、`--qr`、`--token-stdin`、`--provider <hypergryph\|gryphline>`、`--vault-id <id>`、`--channel <1\|2>` |
| `beg login` | 校验鹰角通行证并列出可用终末地绑定 | `--qr`、`--token-stdin`、`--provider <hypergryph\|gryphline>`、`--save`（仅 Windows） |
| `beg logout` | 清除本地已保存的通行证会话（`vault.json`） | — |
| `beg accounts` | 列出本地数据库中的账号与记录数 | `--show-ids` |
| `beg stats` | 查看各卡池抽数与星级分布 | `--analysis`（输出完整分析 JSON）、`--account`、`--json` |
| `beg export` | 导出记录为标准 JSON 或 Excel 可读 CSV（不含凭据） | `--format <json\|csv>`、`--out <文件>`、`--account`、`--include-gifts` |
| `beg import` | 导入本工具 JSON 或离愁轩导出文件（**默认干跑预览**） | `--in <文件>`、`--format <auto\|v1\|lcx>`、`--account`、`--new-account`、`--pool-map <文件>`、`--apply`（实际落库并自动备份） |
| `beg backup` | 立即生成一份完整数据库快照至 `backups/` | — |
| `beg restore` | 列出数据库备份，或执行合并恢复（**默认干跑预览**） | 不带参数列出备份；`--in <文件名或路径>`、`--apply` |
| `beg update` | 检查新版、热更图鉴/UP 规则或快捷升级程序 | `--check`（默认）、`--media`、`--media-zip <文件>`、`--apply`、`--mirror <auto\|ghfast\|ghproxy\|ghproxy_org\|jsdelivr\|direct\|custom>`、`--custom-mirror <https前缀>`、`--prerelease` |
| `beg version` | 显示当前版本号 | `--json` |

---

## 数据位置、备份与隐私安全

- **数据保存在哪里**：
  - **Windows 安装版 / 桌面便携版 / 命令行便携版**：默认均保存在程序同级的 `data` 文件夹内（源码运行默认在当前工作目录的 `data` 文件夹，均可通过 `--data-dir` 或环境变量 `BEG_DATA_DIR` 修改）。升级版本时只需**保留原有的 `data` 文件夹**（使用界面内置快捷更新与升级会自动保留），替换其余程序文件即可无损继承历史记录。
    - `data/backups/`：自动及手动生成的数据库快照（`.sqlite`）；
    - `data/exports/`：界面一键导出的 JSON / CSV 文件及长图/组图 PNG 图片；
    - `data/media-override/`：热同步或离线导入的新干员立绘、武器图标、卡池横幅与卡池 UP 表；
    - `data/up-map.override.json`：可选的用户手工卡池 UP 六星覆盖文件。
  - **Android 手机端**：抽卡数据与热更图鉴均保存在本机应用沙盒内（**卸载应用会清除本地数据**）；长期留存或换机请通过「导入/导出 → 导出 JSON」调用系统分享保存到外部存储。
- **如何备份与清除**：桌面端可随时在界面「导入/导出」中导出完整备份或创建手动快照，导入、恢复与删除角色前也会自动创建整库备份；如需彻底清理 Windows 端数据，退出程序后删除 `data` 文件夹即可。
- **本地服务与桌面安全边界**：桌面版仅允许窗口在本地回环地址内跳转，并在系统临时目录（如 `%TEMP%`、压缩包预览目录）或只读目录启动时主动弹窗拦截，防止记录丢失；网页界面仅在本机回环地址启动并附带本次运行随机生成的访问密钥与本机源校验，**不会向局域网或外网开放**；请**不要**将地址栏里带有 `#k=...` 的完整地址或你的抽卡链接截图/分享给他人。
- **隐私遮罩与头像**：界面默认开启隐私遮罩，此时会隐藏账号编号、将昵称展示为「管理员」并将头像展示为内置女管理员头像（资源缺失时回退为「终」字占位），多账号下拉选项仅显示渠道与稳定编号；点击昵称旁的眼睛图标可切换显示明文，点击左上角头像可选择预设头像、干员头像或上传本地图片居中裁剪（64 KB 上限）作为头像；隐私开关、展示五星与上次选中账号会在重启后自动保留。
- **通行证与缓存凭据提示**：Windows 端勾选加密保存的通行证会话与路线 A 复用的查询凭据，均通过当前 Windows 账户的系统保护能力加密存储于本地（同电脑、同 Windows 登录用户下的其他程序原则上仍可请求解密），请勿在公用电脑使用。不再使用时请点击「清除全部」（或运行 `beg.cmd logout`），并前往 [user.hypergryph.com](https://user.hypergryph.com/) 手动退出对应设备会话。

---

## CI 与构建状态

| 工作流 | 状态 | 覆盖范围 |
|---|---|---|
| **CI (`ci.yml`)** | [![CI](https://github.com/moton16/better-endfield-gacha/actions/workflows/ci.yml/badge.svg)](https://github.com/moton16/better-endfield-gacha/actions/workflows/ci.yml) | Windows + Ubuntu 双平台类型检查、构建与产物校验；正式版 Tag（`v*`）触发全量测试 |
| **Android APK (`android-apk.yml`)** | [![Android APK](https://github.com/moton16/better-endfield-gacha/actions/workflows/android-apk.yml/badge.svg)](https://github.com/moton16/better-endfield-gacha/actions/workflows/android-apk.yml) | 云端编译并签名 Android APK 与 `.sha256` 校验文件；支持手动触发与 `android-v*` Tag 自动发布 |

---

## 文档导航

- **详尽指南与排障**：[QUICKSTART.md](QUICKSTART.md)
- **版本更新日志**：[CHANGELOG.md](CHANGELOG.md)
- **第三方致谢与组件清单**：[NOTICE.md](NOTICE.md) · [THIRD_PARTY.md](THIRD_PARTY.md)
- **开发者文档**：[docs/DEVELOPER.md](docs/DEVELOPER.md)

## License

采用 [MIT](LICENSE) 开源许可（游戏衍生美术资产版权边界详见 [NOTICE.md](NOTICE.md)）。
