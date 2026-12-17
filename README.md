# dsh-llm-antigravity-acp

把本机已登录的 Google Antigravity CLI（`agy`）作为 DeepSeek Harness 一级模型供应商接入的插件。模型出现在输入框右下角的模型选择器里，与 DeepSeek 等直连 provider 同级使用；工具、权限、压缩与子代理由 DSH 负责，模型推理经官方 `agy acp` 的 ACP v1 通道完成。

本仓库是 [lili-luo/dsh-plugin-bundle](https://github.com/lili-luo/dsh-plugin-bundle) 中 `dsh-llm-antigravity-acp` 的个人维护版本，已合入上游 **0.4.2**（`3b558ac`），并保留面向 Windows 与 DSH 0.3.x 的本地修复。上游 MIT 许可与版权声明见 [LICENSE](./LICENSE)。

## 相对上游的本地改动

- **Windows 凭据读取**：`src/credential.ts` 新增 `readWindowsCredentialRaw()`，通过 PowerShell `CredRead` 读取凭据管理器 `gemini:antigravity` 条目，自动识别 UTF-8 与 UTF-16LE blob。`win32` 且 `system: true` 的账号优先读取凭据管理器，失败后回落 token 文件；沙箱账号（`system: false`）不读取整机共用的条目，避免串号。
- **上下文窗口截断判据**：`src/runtime.ts` 的 `cappedConfiguredContextWindow()` 仅在预检确认二进制 **`locked`** 时把显式窗口截到 256,000；预检结果为 `unknown`（缺少解锁脚本或脚本执行失败）或 `unlocked` 时保留显式 `contextWindow` 设置。
- **图片请求目标兼容**：`src/adapter.ts` 覆盖 `imageRequestTarget`，缺宽高或字节数时回落到 2048 / 5 MiB，只输出 `maxImageBytes` / `imageTargetBytes`。
- **系统提示适配**：`src/history.ts` 在 `bridgeSystemPrompt` 中保留针对 `agy 1.5.26+` 的 `call_mcp_tool` 禁令与 `isTruncatedImage` 容器完整性检查。
- **工具元数据**：`src/mcp-bridge.ts` 保留 `BridgeTool._meta`，支撑 `antigravity/alwaysLoad`。
- **路径防护**：`src/tool-bridge.ts` 保留 `isRemoteOrDevicePath`，防止 Windows UNC / 设备路径在 `realpathSync` 阶段触发 SMB 认证。
- **入口兜底**：`src/index.ts` 保留 `positiveInteger` 宽高兜底与 `isTruncatedImage` 拦截。
- **会话内联图片与工具元数据**：`src/runtime.ts` 保留 `_meta.antigravity.forceAllToolsEager: true`、`deliverResults` 的同会话 `cancel` + `session/prompt` 内联图片投递与 `buildToolResultPromptBlocks`、`listTools` 的每工具 `_meta: { 'antigravity/alwaysLoad': true }`。
- **兼容范围**：`package.json` 的 `engines.dsh` 为 `>=0.2.0-rc.1 <0.4.0-0`（覆盖 DSH 0.2.x 与 0.3.x）。
- **测试**：包含本地新增的 `tests/credential.test.mjs`、`tests/tool-guard.test.mjs` 与扩展后的 `tests/runtime.test.mjs`。

已合入的上游 0.4.2 变更（`e322425` 之后）：

- `5f6fef4`：DSH 0.3 模型菜单只暴露共享 `conversation.input.model.options` slot 时，回落到该 slot 注册参数选择，修复上下文选项丢失。
- `71f34ca`：浏览器半侧跟随配置的 provider id（`status()` 上报 `provider`，不再硬编码 `antigravity`）。
- `5844511`：等待宿主身份就绪后再激活 composer 控件，重试失败的 status 读取。
- `d6fc474`：声明支持 DSH 0.3.x，`FALLBACK_PLUGIN_VERSION` 升至 `0.4.2`。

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
| 模型 | Gemini 4（Hydrogen / Neon / Carbon / Argon）、Gemini 3.8 Flash、Claude 5.5（Opus / Sonnet）；模型目录对齐 ACP `session/new`，可用供应商级或账号级 `visibleModels` 裁剪 |
| 上下文 | 按模型声明窗口（解锁后 1,048,576；未解锁按 256,000）；显式设置仅在预检确认为 `locked` 时截断（本地修复）；DSH 默认在窗口 80% 触发压缩 |
| 思考强度 | 按模型能力声明 `Low` / `Medium` / `High` / `XHigh` / `Max`，映射为 ACP `thought_level`；同会话切换不重建 |
| 思考流与用量 | `agent_thought_chunk` → reasoning 块；通过 `node:sqlite` 只读读取 `$home/agy/conversations/<sessionId>.db`，逐步上报真实 `TokenUsage`，点亮 DSH 多步用量面板与 `ContextMeter`；缺少会话库时回退轮末归一化用量 |
| 子代理 | 每个 `(sessionId, purpose)` 一个 ACP 会话；`spawn` / `fork` / `team` / `workflow`、标题生成与压缩摘要互不阻塞 |
| 长输出 | `max_tokens` 停止时在同会话自动续写（默认 3 次） |
| 图片 | DSH 附件以 ACP 图片块发送；工具返回的图片以 MCP 图片内容回填（含本地同会话内联修复） |
| 工具输出上限 | `agy` 对单个 MCP 结果有 10,240 字节上限；插件将结果收敛到 9,600 UTF-8 字节：`read` 保留头部完整行并附下一页提示，其他工具保留头尾 |
| 取消与重试 | 取消发送 `session/cancel` 并释放挂起调用；错误映射到 `AUTH` / `QUOTA` / `RATE_LIMIT` / `TIMEOUT` / `TRANSPORT` / `SERVER`，交给 `dsh-llm-retry` 退避重试 |
| 额度 | 输入框旁药丸显示当前模型组每周剩余比例；5 小时窗口归零或出现低余量瓶颈时切换为瓶颈提示。`quotaSource: cli`（默认，调用 `agy -p /usage`）或 `cloudcode`（直连 Cloud Code PA 接口，需要自行提供 OAuth 客户端，见下文） |
| 降级线路判定与自动重答 | 基于 `gen_metadata` 账单检查五类信号（128K 截断、缓存断崖、解码过快、2048 块缓存、High 及以上零思考）；`degradeAction` 取 `truncation`（默认，只对 128K 截断拒收重答）、`observe`、`legacy` |
| 设置页 | 工具执行方、提示词混淆（仅 DSH 执行时显示）、上下文窗口、超长续写、降智处理、额度查询、额度切号等统一为行式控件，选中即生效 |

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

- `accounts` 列表是账号的唯一来源；带 `system: true` 的条目是「本机」账号，直接复用本机现有登录；其余账号各有独立 `$HOME` 沙箱（macOS 使用空密码独立钥匙串，Linux 断开 D-Bus 会话总线，Windows 只读取自己目录下的 `antigravity-oauth-token`）。
- **Windows 说明**：凭据管理器整机共用一份，本机账号的登录态存储在 `gemini:antigravity` 条目中，插件仅对 `system: true` 账号以只读 `CredRead` 读取（本地修复）；沙箱账号不读取该条目，避免串号。
- 调度：额度感知双窗口轮询 + 会话粘性；`quotaSwitchThreshold` 默认 `5`（0–50），任一活跃窗口剩余不高于该值且池内有更充裕账号时提前轮换切号。
- 额度归属：药丸按当前选中模型走调度器同一规则解析服务账号，只读取该账号自己的窗口；账号未开通该模型时显示「未开通」。

## 环境要求

- DeepSeek Harness：`0.2.x`（从 `0.2.0-rc.1` 起）与 `0.3.x`（已在 `0.3.0-rc.3` 上验证）；`engines.dsh`: `>=0.2.0-rc.1 <0.4.0-0`
- Node.js ≥ 22.19
- 本机已安装官方 `agy` CLI（≥ 1.5.0）并完成过一次登录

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
| `contextWindow` | `0` | 全局窗口：`0` 按模型选择（解锁后 1,048,576，否则 256,000）；显式值按所设执行（本地修复：仅 `locked` 截断）；账号级在此基础上收窄 |
| `engineMode` | `native` | 工具执行方：`native`（Antigravity 执行）或 `bridge`（DSH 执行，可即时修改） |
| `promptCloak` | `true` | 提示词混淆，仅 `engineMode: bridge` 下生效并默认开启；`native` 下强制关闭（可即时修改） |
| `quotaSource` | `cli` | 额度查询：`cli` 调用 `agy -p /usage --output-format json`；`cloudcode` 直连 Cloud Code PA，需配置 `DSH_ANTIGRAVITY_OAUTH_CLIENTS`（可即时修改） |
| `quotaSwitchThreshold` | `5` | 额度切号阈值（`0..50` 整数百分比，可即时修改） |
| `degradeAction` | `truncation` | 降智处理：`truncation` / `observe` / `legacy`（可即时修改） |
| `autoPatch` | `true` | 启动前用本机 `agy-patch.py` 检查上下文解锁，确认 `locked` 且允许时就地应用；无法判定时不改二进制，也不缩小已显式设置的窗口 |
| `patchScript` | 空 | 解锁脚本；空则 `~/.gemini/antigravity/tools/agy-patch.py` |
| `maxLiveSessions` | `16` | 同时保留的 ACP 会话上限 |
| `idleSessionTtlMs` | `1800000` | 空闲会话回收时间 |
| `relayAfterMs` | `85000` | 长耗时工具返回“仍在运行”中继提示前的等待时间（毫秒） |
| `longDecodeContinuations` | `3` | 自动续写次数（仅在设置页「超长续写」修改） |
| `warmup` | `true` | 加载时启动进程并读取模型目录 |

启动时会把旧配置自动迁移到当前结构（`families` → 账号级 `visibleModels`，`systemProfile` / `useSystemAccount` → `accounts` 中 `system: true` 的条目），迁移结果在同一次写入中落盘。

### `cloudcode` 额度查询的 OAuth 客户端

公开仓库不内置 Google OAuth 客户端凭据。`quotaSource: cloudcode` 需要由使用者在进程环境（或账号级 `env`）中通过 `DSH_ANTIGRAVITY_OAUTH_CLIENTS` 提供自己的 OAuth 客户端，取值为 JSON 数组，元素形如 `{ "id": "<client-id>", "secret": "<client-secret>" }`，整体为 `[{"id":"<client-id>","secret":"<client-secret>"}]`。未配置时，默认的 `cli` 额度查询不受影响，`cloudcode` 下的过期 token 刷新不可用。

## 构建与测试

仓库已包含可运行的 `lib/`；仅修改 `src/` 后才需要重新构建。

- `src/*.ts` 由 TypeScript 编译到 `lib/`；`lib/client.js` 由 `src/model-selection.js` + `src/client.js` 按 `scripts/build.mjs` 的 compose 规则合并生成（带逐字节门禁）。
- `scripts/build.mjs` 会从 `DSH_CHECKOUT`、上级目录或 profile 中的 `link:` 依赖推断 DeepSeek Harness 源码 checkout，从中取 `typescript` 与 peer 类型定义。
- 运行测试：`npm test`（使用 `tests/fake-agy.mjs` 模拟 `agy acp` 与 MCP 客户端，覆盖流式思考与正文、用量、工具挂起与回填、并行工具、会话复用、子代理并发、多账号调度、额度轮询、降级重答等）。
- 已知环境差异：在 Windows 且使用较旧的 0.2.x 源码 checkout 时，`tests/accounts.test.mjs`、`tests/native-engine.test.mjs` 的部分 POSIX 路径 / 符号链接断言与依赖新版 `LlmError.fromFailure` 的降级用例不会全部通过；在 macOS 或更新到匹配的 0.3.x checkout 后运行可避免。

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

- 上游：<https://github.com/lili-luo/dsh-plugin-bundle>（子目录 `dsh-llm-antigravity-acp`）；最近合入基准 `3b558ac`（0.4.2，2026-12-17）。核对上游是否有新提交：`git ls-remote https://github.com/lili-luo/dsh-plugin-bundle.git refs/heads/main`。
- 本仓库：<https://github.com/niszhum/dsh-llm-antigravity-acp>，按上述本地改动清单独立维护；合入上游新版本时请逐项核对本地修复是否仍然保留。
- 许可：MIT，原始版权 (c) 2026 lili-luo，修改部分 (c) 2026 niszhum，详见 [LICENSE](./LICENSE)。
