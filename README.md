# dsh-llm-antigravity-acp

把本机已登录的 Google Antigravity CLI（`agy`）作为 DeepSeek Harness 一级模型供应商接入的插件。模型出现在输入框右下角的模型选择器里，与 DeepSeek 等直连 provider 同级使用；工具、权限、压缩与子代理由 DSH 负责，模型推理经官方 `agy acp` 的 ACP v1 通道完成。

本仓库是 [lili-luo/dsh-plugin-bundle](https://github.com/lili-luo/dsh-plugin-bundle) 中 `dsh-llm-antigravity-acp` 的个人维护版本，已合入上游 **0.4.13**（`946548c`，2026-12-25），并保留面向 Windows 与 DSH 0.3.x / 0.4.x 的本地修复。上游 MIT 许可与原始版权声明见 [LICENSE](./LICENSE)。

## 相对上游的本地改动

- **图片请求目标兼容**：`src/adapter.ts` 覆盖 `imageRequestTarget`，旧附件记录缺宽高或字节数时回落到 2048 / 5 MiB，只输出 `maxImageBytes` / `imageTargetBytes`。
- **截断图片防护**：`src/history.ts` 的 `isTruncatedImage` 只拦截能证明不完整的 PNG / JPEG / GIF / WebP 容器；`src/index.ts` 的 `readImage` 用 `positiveInteger` 兜底宽高并跳过截断附件。
- **工具元数据**：`src/mcp-bridge.ts` 保留 `BridgeTool._meta`，支撑 `antigravity/alwaysLoad`。
- **急切工具声明**：`src/runtime.ts` 在 `loadSession` 与正式会话 `newSession` 的 `_meta.antigravity` 中带 `forceAllToolsEager: true`，并在 `listTools` 为每个工具加 `_meta: { 'antigravity/alwaysLoad': true }`；`src/history.ts` 的 `bridgeSystemPrompt` 相应说明 DSH 工具位于 `dsh` MCP 服务器，不应调用裸 `call_mcp_tool`。
- **路径防护**：`src/tool-bridge.ts` 保留 `isRemoteOrDevicePath`，防止 Windows UNC / 设备路径在 `realpathSync` 阶段触发 SMB 认证。
- **会话内联图片投递**：`src/runtime.ts` 的 `deliverResults` 在工具结果带真实图片时，于同一 `sessionId` 上 `session/cancel` 后通过 `session/prompt` 发送 `buildToolResultPromptBlocks` 构造的 `<tool_result>` 文本与紧随其后的图片块，避免 `agy` 的 `offloadMedia` 把大图卸载成路径文本；`turn.finished` 续接分支同样使用该 blocks 并记入 `conv.reanswer.blocks`。
- **兼容范围**：`package.json` 的 `engines.dsh` 为 `>=0.2.0-rc.1 <0.5.0-0`（覆盖 DSH 0.2.x、0.3.x 与 0.4.x）。
- **测试**：包含本地新增的 `tests/tool-guard.test.mjs`（截断图片、Windows 路径防护与 `native workspace-write` 拒绝用例）。

随上游 0.4.10 已由上游原生实现取代、不再单独维护的旧本地改动：

- **Windows 凭据读取**：上游 0.4.7 起对本机账号通过 `agy login --status` 读取身份、`agy usage --json` 读取额度，凭据留在官方 CLI；旧的 `readWindowsCredentialRaw`（PowerShell `CredRead`）与 `tests/credential.test.mjs` 已移除。
- **Cloud Code OAuth 客户端外置**：上游 0.4.3 起发行包不再内置 OAuth 客户端密钥，凭据过期时经已登录账号的官方 CLI 刷新；不再需要 `DSH_ANTIGRAVITY_OAUTH_CLIENTS`。
- **上下文窗口截断判据**：上游 0.4.10 的 `ContextProbe` 对 `agy ≥ 1.5.32` 使用官方 ACP 压缩（`AGY_CLI_AUTO_COMPACT_OVERRIDE`，默认 512,000，上限 786,432），旧的 `cappedConfiguredContextWindow` 判据已被取代。

已合入的上游 0.4.3–0.4.13 主要变更：

- `0.4.13`（`946548c`）：新增多账号 7 天周配额预热——`weeklyWarmup` / `weeklyWarmupGroups` 即时生效配置、`quotaWarmup` 远程接口与设置页「一键预热」/ 单账号「预热」/「待预热」徽标；针对满额且 7 天倒计时未启动的周配额组，经 Cloud Code 直连发送极小额请求启动周期（不拉起 `agy acp`），冷却记录原子持久化到 `<pluginHome>/warmup-history.json`（自动成功 6 天 / 失败 1 小时，手动全量 4 小时）。
- `0.4.12`（`acd50bc`）：适配 `agy 1.6.x` 内置 `schedule` 后台交接（保持 `in_progress` 的移交帧立即以 `background` 结算镜像并唤醒 `wait_background`，真实终态跨回合补记 `completedMirrors`）；冷重放预算 160 KB → 140 KB，并为超长非工具历史消息补齐预算内截断；前端设置客户端同时解析 DSH 0.4 的 `remote:antigravityAcp` 关联键与旧 `remote.antigravityAcp` 键；登录面板移除终端命令框。
- `0.4.11`（`cf0d302`）：新增 `agy 2.40+` Unified OAuth 通道、双通道检测与 ACP elicitation（`ask_question`）桥接。
- `0.4.10`（`0665e46`）：修复 `agy` 把 `⚠ INVALID_ARGUMENT (code 400)` 当作正常回答显示的问题；仅在成功加载新工具组、尚无正文且没有操作重放风险时，在原生命令安全的前提下重建一次会话并沿用工具结果。
- `0.4.9`（`a82fdc1`）：修复 `agy` 将模型额度耗尽与登录过期提示作为普通回复发出时不切号的问题；换号时保留已有的 DSH 工具结果。
- `0.4.8`（`b2654fd`）：新增 Google 企业版 / 团队版套餐识别与徽标，修正 `Gemini Teams Premium` 误标，适配企业套餐配额展示。
- `0.4.7`（`378b397`）：修复 Windows 本机额度误报未登录与 Android/Termux 新建会话失败，兼容 `agy` 统一登录。
- `0.4.6`（`eb728c7`）：原生模式插话（steering）、原生工具分步显示（`agy_native` 镜像）与后台等待检查点。
- `0.4.5`（`441c2ea`）：解析实际生效的 ACP 上下文窗口，新增 Gemini Helium。
- `0.4.4`（`038e3c4`）：宿主入口只在 `inject` 命名导出声明 `llm`、`subprocess`。
- `0.4.3`（`6e4bcea`）：发行包移除第三方 OAuth 客户端密钥，Cloud Code 过期凭据改由官方 CLI 刷新。

## 工作方式

```mermaid
flowchart LR
    DSH[DSH agent loop] -->|stream| A[AntigravityAdapter]
    A -->|ACP v1 stdio| F["agy acp --process-per-session"]
    F -->|每个会话独立 worker| W[模型会话]
    W -->|HTTP MCP tools/call| B[127.0.0.1 MCP 桥]
    B -->|挂起，交给 DSH 执行| DSH
```

## 能力概览

| 能力 | 说明 |
| --- | --- |
| 模型 | Gemini 4（Hydrogen / Neon / Carbon / Argon）、Gemini Helium、Claude 5.5（Opus / Sonnet）等；模型目录对齐 ACP `session/new`，可用供应商级或账号级 `visibleModels` 裁剪 |
| 上下文 | `agy ≥ 1.5.32` 走官方 ACP 压缩阈值（默认 512,000，上限 786,432）；旧版 CLI 在验证解锁后最多声明 1,048,576，未验证时 256,000；按模型与账号只收窄不放大；DSH 默认在窗口 80% 触发压缩 |
| 思考强度 | 按模型能力声明 `Low` / `Medium` / `High` / `XHigh` / `Max`，映射为 ACP `thought_level`；同会话切换不重建 |
| 思考流与用量 | `agent_thought_chunk` → reasoning 块；通过 `node:sqlite` 只读读取 `$home/agy/conversations/<sessionId>.db` 的 `gen_metadata`（旧版 `steps`）账单，逐步上报真实 `TokenUsage`，点亮 DSH 多步用量面板与 `ContextMeter` |
| 子代理 | 每个 `(sessionId, purpose)` 一个 ACP 会话；`spawn` / `fork` / `team` / `workflow`、标题生成与压缩摘要互不阻塞 |
| 原生模式插话与工具步骤 | 任务进行中可经 DSH「插话」补充文字或图片，不主动取消在途内置工具；`mirrorNativeSteps` 默认开启，`agy_native` 镜像显示内置工具步骤（仅记录，不重复执行） |
| 长输出 | `max_tokens` 停止时在同会话自动续写（默认 3 次） |
| 图片 | DSH 附件以 ACP 图片块发送；工具返回的图片以 MCP 图片内容回填，含本地同会话内联修复 |
| 工具输出上限 | `agy` 对单个 MCP 结果有 10,240 字节上限；插件将结果收敛到 9,600 UTF-8 字节：`read` 保留头部完整行并附下一页提示，其他工具保留头尾 |
| 取消与重试 | 取消发送 `session/cancel` 并释放挂起调用；错误映射到 `AUTH` / `QUOTA` / `RATE_LIMIT` / `TIMEOUT` / `TRANSPORT` / `SERVER` / `INVALID_REQUEST` 等，交给 `dsh-llm-retry` 按策略退避重试 |
| 额度 | 输入框旁药丸显示当前模型组每周剩余比例；5 小时窗口归零或出现低余量瓶颈时切换为瓶颈提示。`quotaSource: cli`（默认，`agy ≥ 1.5.22` 用 `agy usage --json`，旧版 `-p /usage`）或 `cloudcode`（直连 Cloud Code PA，过期凭据经官方 CLI 刷新） |
| 周配额预热 | 满额且 7 天倒计时未启动（空 `resetTime`、已到重置点或 7 天满窗滑动）的周配额组可自动或手动预热：`weeklyWarmup` 默认关闭，开启后每 5 分钟及配额刷新后检测；直连 Cloud Code PA 发送极小额请求，不拉起 `agy acp`、不污染会话；设置页账号区支持「一键预热」（4 小时冷却、上限 3 并发）与单账号「预热」及「待预热」徽标 |
| 降级线路判定与自动重答 | 基于 `gen_metadata` 账单检查五类信号（128K 截断、缓存断崖、解码过快、2048 块缓存、High 及以上零思考）；`degradeAction` 取 `truncation`（默认，只对 128K 截断拒收重答）、`observe`、`legacy` |
| 设置页 | 工具执行方、提示词混淆（仅 DSH 执行时显示）、上下文窗口、超长续写、降智处理、额度查询、额度切号、7 天周配额预热、原生工具分步显示等统一为行式控件，选中即生效 |

## 工具执行方

| | Antigravity 执行（`engineMode: native`，默认） | DSH 执行（`engineMode: bridge`） |
| --- | --- | --- |
| 启动 | `agy acp`（官方原样，不加载自定义 agent） | `agy acp --agent dsh-bridge` |
| 内置工具 | 保留 `read_file` / `edit_file` / `write_file` / `run_command` | 关闭（`tools: []` + `excludeDefaultComponents: true`） |
| 文件操作与命令 | `agy` 执行，工作目录绑定当前工作区，权限跟随 DSH 沙箱并逐次审批 | DSH 执行，审批与沙箱由 DSH 负责 |
| DSH 工具 | 经 MCP 挂载不与内置工具重叠的部分（子代理、技能、待办、Workflow 等） | 全部 DSH 工具经每会话独立 MCP 端点挂载为 `mcp_dsh_<name>` |
| 提示词混淆 | 自动关闭并隐藏该设置项 | 默认开启（可在设置页关闭） |

在设置页可即时切换；切换时插件重启 `agy` 进程，并按 DSH 历史重建当前会话。

## 多账号与凭据

- `accounts` 列表是账号的唯一来源；带 `system: true` 的条目是「本机」账号，直接复用本机现有登录；其余账号各有独立 `$HOME` 沙箱（macOS 使用空密码独立钥匙串，Linux 断开 D-Bus 会话总线，Windows 强制使用各自目录下的凭据文件）。
- **Windows 说明**：0.4.7 起本机账号的身份与额度由官方 CLI 回答（`agy login --status` 要求 agy ≥ 1.5.28，`agy usage --json` 要求 agy ≥ 1.5.22），插件不再自行读取 Windows 凭据管理器；沙箱账号不共享整机条目，避免串号。
- 调度：额度感知双窗口轮询 + 会话粘性；`quotaSwitchThreshold` 默认 `5`（0–50），任一活跃窗口剩余不高于该值且池内有更充裕账号时提前轮换切号。
- 额度归属：药丸按当前选中模型走调度器同一规则解析服务账号，只读取该账号自己的窗口；账号未开通该模型时显示「未开通」。

## 环境要求

- DeepSeek Harness：`0.3.x` / `0.4.x`（已在 `0.3.0-rc.3` 上验证）；`engines.dsh`: `>=0.2.0-rc.1 <0.5.0-0`
- Node.js ≥ 22.19
- 本机已安装官方 `agy` CLI（`>= 1.5.0`）并完成过一次登录；本仓库在 `agy 1.6.3` 上验证。Windows 本机账号的身份与额度查询建议使用 `agy ≥ 1.5.28`

## 安装

从本仓库安装（预编译的 `lib/` 已随仓库提供，无需本地构建）：

```sh
dsh plugin --profile desktop add "git+https://github.com/niszhum/dsh-llm-antigravity-acp.git#main"
```

从本地目录安装：

```sh
dsh plugin --profile desktop add "file:D:/path/to/dsh-llm-antigravity-acp"
```

安装后重启 DSH。使用 `file:` 协议时，改动源码并重新构建后，如果 `pnpm install` 提示 `Already up to date` 而没有刷新 profile 副本，请先删除 `profiles/<name>/node_modules/dsh-llm-antigravity-acp` 再安装。

## 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `provider` | `antigravity` | 路由 id |
| `displayName` | `Antigravity` | 模型菜单的分组显示别名（可即时修改） |
| `modelDisplayNames` | `{}` | 模型 ID → 显示别名，只影响展示（可即时修改） |
| `command` | 空 | `agy` 绝对路径；空则在平台默认位置与 `PATH` 中查找 |
| `home` | 空 | 隔离目录；空则为 `$DSH_HOME/cache/antigravity-acp`，账号池亦建在其下 |
| `accounts` | `[]` | 账号列表；本机账号为 `system: true` 条目，其余字段：`id`、`displayName`、`home`、`enabled`、`env`、`visibleModels`、`contextWindow`、`priority`、`weight` |
| `contextWindow` | `0` | 全局窗口：`0` 为自动；`agy ≥ 1.5.32` 走官方 ACP 压缩阈值（默认 512,000，上限 786,432）；旧版 CLI 见上文 |
| `defaultEffort` | `high` | 请求未带档位时的配置兜底 |
| `mirrorNativeSteps` | `true` | 原生模式显示独立工具步骤及后台等待检查点，下一回合生效 |
| `engineMode` | `native` | 工具执行方：`native`（Antigravity 执行）或 `bridge`（DSH 执行，可即时修改） |
| `promptCloak` | `true` | 提示词混淆，仅 `engineMode: bridge` 下生效并默认开启；`native` 下强制关闭（可即时修改） |
| `quotaSource` | `cli` | 额度查询：`cli` 由本机 `agy` 查询（`usage --json`）；`cloudcode` 直连 Cloud Code PA 接口（可即时修改） |
| `quotaSwitchThreshold` | `5` | 额度切号阈值（`0..50` 整数百分比，可即时修改） |
| `weeklyWarmup` | `false` | 7 天周配额自动预热开关：开启后每 5 分钟及配额刷新后检测满额且未开始倒计时的周配额组（可即时修改） |
| `weeklyWarmupGroups` | `["gemini","argon","claude"]` | 参与 7 天周配额预热的配额组，至少保留 1 组（可即时修改） |
| `degradeAction` | `truncation` | 降智处理：`truncation` / `observe` / `legacy`（可即时修改） |
| `fastDecodeWallTps` | `{ hydrogen: 330, neon: 175, carbon: 130, argon: 120 }` | 「解码过快」信号的各模型族速度上限（tok/s），`0` 关闭该族信号 |
| `autoPatch` | `true` | 仅旧版 CLI 使用：启动前用本机 `agy-patch.py` 检查上下文解锁；`agy 1.5.32` 起跳过脚本 |
| `patchScript` | 空 | 解锁脚本；空则 `~/.gemini/antigravity/tools/agy-patch.py` |
| `maxLiveSessions` | `16` | 同时保留的 ACP 会话上限 |
| `idleSessionTtlMs` | `1800000` | 空闲会话回收时间 |
| `parkSettleMs` | `250` | 并行工具调用归并窗口 |
| `coldSwitchSettleMs` | `80` | 新建冷会话首次切换模型/档位后发送首条 `session/prompt` 前的稳定等待毫秒数 |
| `relayAfterMs` | `85000` | 长耗时工具返回“仍在运行”中继提示前的等待时间（毫秒） |
| `longDecodeContinuations` | `3` | 自动续写次数（仅在设置页「超长续写」修改） |
| `warmup` | `true` | 加载时启动进程并读取模型目录 |

启动时会把旧配置自动迁移到当前结构（`families` → 账号级 `visibleModels`，`systemProfile` / `useSystemAccount` → `accounts` 中 `system: true` 的条目），迁移结果在同一次写入中落盘。

## 构建与测试

仓库已包含可运行的 `lib/`；仅修改 `src/` 后才需要重新构建。

- `src/*.ts` 由 TypeScript 编译到 `lib/`；`lib/client.js` 由 `src/model-selection.js` + `src/client.js` 按 `scripts/build.mjs` 的 compose 规则合并生成（带逐字节门禁）。
- `scripts/build.mjs` 会从 `DSH_CHECKOUT`、上级目录或 profile 中的 `link:` 依赖推断 DeepSeek Harness 源码 checkout，从中取 `typescript` 与 peer 类型定义。
- 运行测试：`npm test`（使用 `tests/fake-agy.mjs` 模拟 `agy acp` 与 MCP 客户端，覆盖流式思考与正文、用量、工具挂起与回填、并行工具、会话复用、子代理并发、多账号调度、额度轮询、降级重答、原生插话、7 天周配额预热等）。
- 已知环境差异（Windows 非提权终端，TypeScript 6.0.3 + npm 发布的 `@deepseek-ai/dsh-llm@0.4.0-rc.1` 等 peer 类型）：`npm test` 全套 436 项中 426 通过、9 失败、1 跳过；9 项失败与 0.4.11 基线（424 项 / 414 通过 / 9 失败 / 1 跳过）为同一组环境用例——`tests/accounts.test.mjs` 7 项（6 项 POSIX 路径与命令格式断言 + 1 项 symlink `EPERM`）、`tests/native-engine.test.mjs` 1 项 symlink `EPERM`、`tests/unified-upgrade.test.mjs` 1 项 PowerShell 登录命令引号格式正则；跳过 1 项为 `tests/login-compat.test.mjs` 的 `#27`（`process.platform === 'win32'` 跳过）。不再出现旧 0.2.x checkout 的 `LlmError.fromFailure is not a function` 假错。

## 目录结构

```text
dsh-llm-antigravity-acp/
├─ src/                  TypeScript 源码与浏览器半侧 client.js
├─ lib/                  编译产物（随仓库提供）
├─ tests/                node --test 测试套件与 fake-agy 模拟器
├─ scripts/build.mjs     构建与客户端组包门禁
├─ locale/               中英文界面文案
├─ cordis.patch.yml      DSH 插件 bundle 声明
├─ package.json
└─ README.md
```

## 上游来源与许可

- 上游：<https://github.com/lili-luo/dsh-plugin-bundle>（子目录 `dsh-llm-antigravity-acp`）；最近合入基准 `946548c`（0.4.13，2026-12-25）。核对上游是否有新提交：`git ls-remote https://github.com/lili-luo/dsh-plugin-bundle.git refs/heads/main`。
- 本仓库：<https://github.com/niszhum/dsh-llm-antigravity-acp>，按上述本地改动清单独立维护；合入上游新版本时请逐项核对本地修复是否仍然保留。
- 许可：MIT，原始版权 (c) 2026 lili-luo，修改部分 (c) 2026 niszhum，详见 [LICENSE](./LICENSE)。
