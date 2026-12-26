# Secure ADE 功能对齐审计：思考强度、ultracode 及其他启动/运行中控制

- 日期：2026-12-22。只读审计，没有改动项目里的任何文件，也没有运行项目里的任何脚本或构建。
- 对象：`C:/Users/Administrator/Documents/ccccc/ade`（Tauri 外壳；`src/` 界面；`crates/ade-core` 安全内核：网关、策略、角色、计划、记忆、检查、流水线；`agent-host/main.ts` 主机，每个任务一个进程，用 Claude Agent SDK 的 `query()` 流式输入模式）。
- SDK：`@anthropic-ai/claude-agent-sdk` 0.3.353（内置 Claude Code 2.1.353）。
- 记号：`sdk.d.ts:N` = `ade/agent-host/node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` 第 N 行；`probe:N` = `ade/docs/policy-coverage-probe.md` 第 N 行（项目自己 2026-12-22 用假模型跑的探测）；`main.ts`、`lib.rs`、`policy.rs`、`gateway.rs`、`openai.rs` 分别在 `ade/agent-host/` 和 `ade/crates/ade-core/src/` 下。
- “据 sweep”= 来自本次审计的分项调研记录，URL 由分项调研打开过，我这次没有重新打开；“未验证”= 没有可核对的来源，或没有实际跑过；“未核实”= 核查后仍没有定论。
- 核实：P0/P1 行背后的 108 条说法经过对抗式核查，99 条成立、8 条被推翻、1 条存疑。被推翻的已按核查结果改正，存疑的标“未核实”；`policy-tool-catalog` 因此从 P0 降为 P1。定稿时我又自查出两处过时内容（`cross-session-inbound` 降为 P2，`best-of-n` 的现状改为“部分”）。都列在第 7 节“核实记录”。

## 1. 结论

是疏忽，而且同类的遗漏不止这一处。SDK 0.3.353 早就有 `Options.effort`（low/medium/high/xhigh/max，sdk.d.ts:2141）、`Options.thinking`（sdk.d.ts:2134）、`Settings.ultracode`（sdk.d.ts:10823）、`Settings.fastMode`（sdk.d.ts:10835），还有运行中修改用的 `Query.applyFlagSettings`（sdk.d.ts:3544）。项目自己的探测文档也已经测出它们发到模型时的字段（probe:118-138）。但主机配置、`query()` 参数、内核任务配置和界面里一个都没有接（main.ts:29-62、543-555；`src/` 里搜不到 effort/thinking/ultracode）。结果是每个任务都用 Claude Code 的默认强度（Claude 模型 medium，第三方模型名 high，probe:122、125），用户调不了；主机把思考内容丢掉（main.ts:468-469）；ultracode 和快速模式完全用不了。同时漏掉的还有：
- 运行中控制：打断当前一轮（现在只能结束任务）、换模型。
- 能力和用量：模型能力发现，上下文用量显示。
- 回答通道：AskUserQuestion 现在即使批准，模型也收不到答案。
- 安全：子 agent 的身份没有进入审批卡和审计；策略里的工具清单已过时（Workflow、Monitor、Cron* 等都落到“未知工具”）；技能里内嵌的 shell 命令绕过 PreToolUse 闸门；花费上限只由不受信任的主机执行；网关不按服务商处理强度和思考字段（OpenAI 格式会全部丢掉）。

之前的调研没发现这些，是因为它看的是界面外观和设计趋势（Orca 长什么样、配色、布局）。它没有逐项对照 SDK 的 Options、Query、Settings 接口，也没有对照 Claude Code 和 Orca 在每个任务上给用户的启动控制和运行中控制（强度滑块、ultracode 开关、快速模式、权限模式、打断、回退）。

## 2. 差距总表

排序：P0、P1、P2、no、done。“谁有”只列有来源的产品。工作量：S 不到 2 天，M 约 1 周，L 超过 1 周。
定稿后：P0 13 项，P1 17 项，P2 24 项，不做 8 项，已有 19 项。

| 能力 | 谁有 | SDK 支持 | 本应用现状 | 级别 | 安全影响 | 怎么做 | 工作量 |
|---|---|---|---|---|---|---|---|
| 思考强度：每任务选择、运行中修改、角色/阶段默认 `effort-level` | Claude Code CLI/桌面/VS Code、Orca、Codex、Agent SDK | `Options.effort`、`Query.applyFlagSettings({effortLevel})`、`AgentDefinition.effort`、`ModelInfo.supportedEffortLevels`、env `CLAUDE_CODE_EFFORT_LEVEL` | 缺：从不传，固定默认（Claude medium、第三方 high） | P0 | 强度越高花费越多；上限由内核定 | 任务配置加 effort；主机传 `effort`，运行中 `applyFlagSettings`；编辑器加强度控件（3.1） | M |
| 强度上限由内核执行 `effort-cap` | Claude Code（托管 `maxEffortLevel`/`lockedEffortLevel`、企业按角色限制） | `Settings.maxEffortLevel`：任何设置来源都生效，多个来源取最低值，包括 `query()` 的 `settings`（--settings 层）；`modelSettings.<m>.maxEffortLevel` 按模型替换它（sdk.d.ts:10797、10812）。只在客户端钳制，通过 `CLAUDE_CODE_EXTRA_BODY` 传的强度不受限（sdk.d.ts:10797）。只读托管层的是 `lockedEffortLevel`（sdk.d.ts:10793） | 缺：网关原样转发请求体 | P0 | 主机不可信，SDK 的上限只在客户端起作用：权威的钳制必须在网关改写 `output_config.effort`，这样也能管住 `CLAUDE_CODE_EXTRA_BODY` | manifest 加 `max_effort`；角色/阶段只降不升；主机启动时设 `settings.maxEffortLevel`（让 SDK 和界面不选出超限的档）；网关解析 JSON 钳制（3.1） | M |
| 思考模式（自适应/预算/关闭）`thinking-mode` | Claude Code、Agent SDK、Orca（部分 agent 有 Off/Auto） | `Options.thinking`（adaptive/enabled+budgetTokens/disabled）、`Settings.alwaysThinkingEnabled`、`ModelInfo.supportsAdaptiveThinking` | 缺 | P0 | 无直接风险；5.5 以后的模型关不掉 | 按模型能力给选项，默认 adaptive（3.2） | S |
| 思考内容显示（纯文本）和思考 token 数 `thinking-display` | Claude Code（Thinking 视图）、Orca（折叠显示推理） | `ThinkingConfig.display: 'summarized'`、`system/thinking_tokens`、`ModelUsage.thinkingTokens` | 缺：主机丢弃 thinking 块 | P0 | 思考文本是模型输出：只按纯文本显示，不写进审计正文 | 主机转发 thinking 事件；可折叠的纯文本块（3.2） | S |
| ultracode（动态多 agent 工作流）`ultracode` | Claude Code（CLI：`/effort` 里按 Tab，或 `/effort ultracode on\|off`；VS Code：模型菜单 Effort 下的 Ultracode 开关）、Orca（Ultracode 预设） | `Settings.ultracode`（`Options.settings` 或 `applyFlagSettings({ultracode})`）、`enableWorkflows`、`workflowSizeGuideline`、`workflowKeywordTriggerEnabled`、env `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` | 缺；`Workflow` 落到“未知工具，问用户” | P0 | 工作流 agent 的调用都经过闸门（探测已证实）；还需要身份转发、Workflow 的明确策略条目、并发上限、内核侧预算 | 见 3.12（含 Workflow 的策略条目，原属 3.8） | M |
| 子 agent 和工作流 agent 的身份进入审批卡与审计 `agent-identity` | Orca（保存 `agentID`）、Claude Code（子 agent 面板） | hook 输入 `agent_id`/`agent_type`、canUseTool `agentID`、请求头 `x-claude-code-agent-id` | 部分：只有消息上的子任务标记；闸门和 canUseTool 都把身份丢了 | P0 | 审计说不清是谁发起的调用；也是 ultracode 的前提 | 主机转发；内核记录；卡片显示（3.7） | S |
| 技能内嵌 shell 命令交给内核决定 `skill-shell-gate` | Claude Code（PreSkillShellCommand 钩子） | hook `PreSkillShellCommand`、`Settings.disableSkillShellExecution` | 缺：只注册了 PreToolUse | P0 | 这类命令不是工具调用，PreToolUse 看不到；有 16 个内置技能 | 注册钩子按 Bash 决定（3.9） | S |
| 模型提问卡（AskUserQuestion）`ask-user-question` | Claude Code（含 Remote Control 转发）、Orca | `AskUserQuestion` 工具；canUseTool 返回 `updatedInput` | 缺：按未知工具处理，批准后模型收到“用户没有回答” | P0 | 答案是用户文本；无人值守阶段直接拒绝 | 问题卡，答案经 `updatedInput` 回传（3.10） | M |
| 打断当前一轮，任务不结束 `interrupt` | Claude Code（Esc）、Orca、Codex | `Query.interrupt()` | 缺：只有结束任务（abort） | P0 | 不用为了停一轮而杀掉整个进程、留下写了一半的文件 | 控制消息 → `interrupt()`；界面加“打断”（3.11） | S |
| 模型能力发现 `model-capabilities` | Orca（读 list_models）、Claude Code（模型菜单） | `Query.supportedModels()` → `supportsEffort`、`supportedEffortLevels`、`supportsAdaptiveThinking`、`supportsFastMode`、`supportsAutoMode` | 缺：`fetch_models` 只留 id | P0 | 不显示无效档位，避免被静默降级 | 主机取能力报给内核；第三方用服务商能力表（3.4） | M |
| 网关按服务商处理强度和思考字段 `gateway-effort-translation` | OpenRouter（会映射 effort）；各服务商文档 | Anthropic 路由透传；OpenAI 路由需要 `reasoning_effort` | 缺：Anthropic 路由原样转发，OpenAI 路由全部丢弃 | P0 | OpenAI 格式服务商上强度控件完全不起作用；可用取值随服务商、模型和接口而变，部分 OpenAI 模型在 Chat Completions 上会以 400 拒绝 `max`；钳制只能放在网关 | 服务商 × 模型 × 接口的能力表：改写、去掉或映射（3.5） | L |
| 内核侧花费和 token 计量、硬上限 `server-spend-meter` | Claude Code（/usage）、Orca（用量） | `Options.maxBudgetUsd`（客户端）、`Settings.modelPricing`（托管层，或宿主应用设 env `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` 后经 `Options.managedSettings` 提供，sdk.d.ts:8447）、结果里的 `total_cost_usd`/`modelUsage` | 部分：只在不受信任的主机里按 Claude 价格估算；网关只记字节数 | P0 | 唯一的花费上限在不可信的主机里；ultracode 和 max 会放大花费；第三方价格默认未知（宿主应用可以提供价格表，但仍在主机侧，副作用未验证） | 网关解析 usage，按价格表累计，超限就拒绝请求并停止任务（3.6） | M |
| 快速模式（speed: fast）`fast-mode` | Claude Code（`/fast`、模型菜单开关）、Orca（Fast 开关）、Codex（service tier） | `Settings.fastMode`、`ModelInfo.supportsFastMode`、env `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS`（探测在应用同样的 env 下不需要它，见 3.3） | 缺 | P0 | 价格更高，计入内核计量；只适用于 Anthropic 一方路由 | 编辑器开关；第三方路由去掉 `speed`（3.3） | S |
| 策略工具清单更新 `policy-tool-catalog` | —（Claude Code 的规则按工具名写） | 25 个内置工具（probe:78）、`disallowedTools` | 部分：清单过时，Workflow/Monitor/Cron*/SendMessage/ListAgents/EnterWorktree/EnterPlanMode 都算“未知工具”（policy.rs:228，问用户，无人值守时自动拒绝）；`ExitPlanMode` 被自动允许（policy.rs:31） | P1（核实后从 P0 降级） | 未知工具一律问用户，本身不放行；问题是审批卡只写“未知工具 X”，用户难以判断（比如出站的 `SendMessage`）。“模型中途自己进计划模式后 shell 全部失效”未核实。Workflow 的条目是 ultracode 的前提，已并入 3.12 | 重写 policy.rs 的分类；主机把不用的工具禁掉（3.8） | S |
| 运行中换模型 `model-switch-midtask` | Claude Code（`/model`）、Orca（终端里 `/model`；聊天界面空闲时选的模型保留在选择器里，从下一条消息起生效，PR #40906，2026-11-11） | `Query.setModel()`、hook `PreModelSwitch` | 缺 | P1 | 网关应只放行任务允许的模型 | 控制消息 → `setModel`，内核先校验 | S |
| 审批模式运行中切换（逐项问/自动改文件/只读）`approval-mode-midtask` | Claude Code、Orca（每个聊天一个权限模式按钮） | `Query.setPermissionMode()`（不用）；应用自己的 manifest | 部分：只能在启动时选“自动改文件” | P1 | 放宽要用户确认并写审计；只在内核里改 | 内核修改 `tools.auto_edit/read_only` | S |
| 审批卡“本任务内不再询问” `approval-remember` | Claude Code（don't ask again）、Orca | canUseTool `suggestions`；返回 `updatedPermissions` | 缺：只有允许/拒绝 | P1 | 规则存在内核、按任务生效、可撤销；不写入 SDK 设置 | 内核保存任务级允许规则 | M |
| 上下文用量环 `context-meter` | Claude Code（上下文表、`/context`）、Orca（context ring） | `Query.getContextUsage()`、`compact_boundary` | 缺 | P1 | 无 | 主机定期获取，界面显示 | S |
| 第三方模型的上下文窗口 `context-window-3p` | Claude Code 网关文档、智谱/Kimi 接入指南 | env `CLAUDE_CODE_MAX_CONTEXT_TOKENS`、`CLAUDE_CODE_AUTO_COMPACT_WINDOW`、`[1m]` 后缀 | 部分：只有 Kimi 预设带 `[1m]`，其他第三方 ID 被当作 1M | P1 | 上下文溢出导致任务失败 | 按服务商/模型的窗口表写 env | S |
| 后台任务面板（子 agent、工作流、后台命令，可单独停止）`background-tasks` | Claude Code 桌面（Background tasks）、Orca | `task_started`/`task_progress`/`task_notification`、`Query.stopTask()`、`agentProgressSummaries` | 缺：事件被丢；子 agent 默认在后台跑，审批可能在本轮结束后才到 | P1 | 单独停止要经过内核并记录 | 主机转发事件；界面加面板 | M |
| 检查点与回退（普通任务）`checkpoints-rewind` | Claude Code（`/rewind`）、Orca（Rewind，可连工作区文件一起回退） | `enableFileCheckpointing`、`Query.rewindFiles()` | 部分：流水线有 git 检查点 `refs/ade/<run>`，普通任务没有 | P1 | SDK 回退直接写文件，不经过工具闸门；还会丢掉用户在检查点之后对同一文件的修改，子 agent（含工作流 agent）的修改通常不恢复。应由内核用 git 做 | 内核每轮做快照，回退由内核执行 | M |
| 普通任务使用独立 worktree `plain-task-worktree` | Claude Code 桌面（worktree 开关）、Orca、Conductor | `cwd` | 部分：普通任务直接在项目根目录运行 | P1 | 并行任务互相覆盖；没法安全回退 | 复用流水线的 worktree 代码 | M |
| 会话记录落盘与清理 `transcript-retention` | Claude Code（`cleanupPeriodDays`） | `Options.persistSession`、`Settings.cleanupPeriodDays` | 缺：每个任务的 claude-config 目录永久保留完整记录 | P1 | 读过的 .env 等内容一直留在磁盘上 | `persistSession:false`，或任务结束后按保留期删除 | S |
| 关闭 Claude Code 自带的自动记忆 `auto-memory-off` | Claude Code | env `CLAUDE_CODE_DISABLE_AUTO_MEMORY`；`Settings.autoMemoryEnabled: false`（sdk.d.ts:10973） | 未设（在 SDK 会话里是否生效，未验证） | P1 | 会绕开内核的记忆审核 | env 设为 1，同时设 `autoMemoryEnabled:false` | S |
| 敏感文件读取需要批准 `secret-read-guard` | Claude Code（`Read(./.env)` 这类 deny 规则） | —（内核策略） | 部分：项目内的读取一律允许，受保护路径只管写 | P1 | .env 内容会进入模型上下文 | 受保护路径加读规则（ask/deny） | S |
| 网关只放行任务选定的模型 `gateway-model-allowlist` | Claude Code（托管 `availableModels`） | `Settings.availableModels`（客户端） | 缺：网关不看 `model` 字段 | P1 | 被攻破的主机可以用真 key 调更贵的模型 | 网关检查 model 在任务允许的集合里 | S |
| 网关按 agent/请求类别记账并剥离 `x-claude-code-*` 头 `gateway-agent-headers` | Claude Code 网关协议 | env `CLAUDE_CODE_GATEWAY_HINT_HEADERS`、默认发送的 `x-claude-code-agent-id` 等 | 缺：这些头原样转发给第三方 | P1 | 会话 id 泄露给第三方；无法按 agent 计量 | 网关读取后剥离 | S |
| 第三方服务的 fable 别名 `fable-alias-3p` | 智谱/Kimi 接入指南 | env `ANTHROPIC_DEFAULT_FABLE_MODEL` | 部分：其他别名都映射了，只有 fable 没有 | P1 | 用 fable 别名的子 agent 会向第三方请求 Claude 模型 | 设为任务模型 | S |
| OpenAI 格式服务商的推理内容回传 `reasoning-roundtrip` | OpenRouter | —（网关） | 缺：推理内容被丢弃 | P1 | DeepSeek 等在带工具时缺少 reasoning_content 会返回 400 | 网关把推理映射成 thinking 块并回传 | M |
| Job 对象失败时拒绝启动 `job-fail-closed` | — | — | 部分：Job 创建/分配失败被 `.ok()` 吞掉，任务照常运行 | P1 | 结束任务时可能杀不干净子进程 | 失败就停止并报错 | S |
| 拒收其他会话发来的消息 `cross-session-inbound` | Claude Code（crossSessionInbound） | `Settings.crossSessionInbound: 'accept'\|'hold'\|'refuse'` | 未显式设置。SDK 类型说明：设了 `CLAUDE_CONFIG_DIR`、又不加载用户设置的 SDK 会话，默认拒收来自其他配置目录的会话的消息（sdk.d.ts:11140）。应用每个任务一个配置目录、`settingSources: []`，所以默认应已拒收（未实测） | P2（定稿自查，从 P1 降级） | 入站默认已拒收，显式设 `refuse` 只是加固；出站的 `SendMessage`/`ListAgents` 归 `policy-tool-catalog`（P1）禁用 | 设置 refuse | S |
| ultrathink 关键词 `ultrathink-keyword` | Claude Code | 提示词关键词；env `CLAUDE_CODE_DISABLE_ULTRATHINK` | 未知：提示词原样透传 | P2 | 无 | 编辑器提示，或关闭 | S |
| 强度快捷键 `effort-shortcuts` | Claude Code（Shift+上/下） | — | 缺 | P2 | 无 | 快捷键 | S |
| 子 agent 单独的强度 `subagent-effort` | Claude Code | `AgentDefinition.effort`、env `CLAUDE_CODE_SUBAGENT_EFFORT` | 缺（主任务强度会带到子 agent，probe:64） | P2 | 受内核上限约束 | 按角色映射 | S |
| API 侧任务 token 预算 `task-budget` | Agent SDK、OpenRouter | `Options.taskBudget`（alpha） | 缺 | P2 | 只是辅助，不能代替内核计量 | 等它稳定 | S |
| 中途改强度时保住缓存 `per-turn-effort` | Claude API、Claude Code | 自动（beta `mid-conversation-output-config-2026-07-01`） | 缺（改强度之后会自动出现） | P2 | 网关需要放行该 beta 头；第三方关闭 | 网关按服务商放行 | S |
| OpenAI Responses API `openai-responses` | OpenAI | — | 缺：只有 chat/completions | P2 | 无；但部分 OpenAI 模型只在 Responses 上接受 `reasoning_effort:'max'`，中途改强度也有 `configuration_update`（https://developers.openai.com/api/docs/guides/reasoning.md，核查时打开） | 新写一个翻译器 | L |
| 消息优先级和来源标记 `message-origin` | Claude Code | `SDKUserMessage.priority`、`origin {kind:'human'}` | 缺 | P2 | 有了来源标记，关键词触发才可控 | 主机给消息打标记 | S |
| 拒绝时附原因、审批卡显示判断依据 `approval-details` | Claude Code、Orca | canUseTool `decisionReason`、`title`、`blockedPath` | 部分 | P2 | 无 | 卡片加字段 | S |
| 用量、限流、重试显示 `usage-ratelimit` | Claude Code（/usage）、Orca | `rate_limit_event`、`api_retry`、`modelUsage` | 部分：只显示重试状态 | P2 | 无 | 转发事件 | S |
| 手动压缩和压缩提示 `compaction` | Claude Code（`/compact`） | `compact_boundary`、hook `PreCompact` | 部分：SDK 自己会自动压缩，界面不知道 | P2 | 无 | 显示提示，加按钮 | S |
| 重启后恢复任务 `resume-after-restart` | Claude Code（resume）、Orca | `Options.resume`、`forkSession` | 缺 | P2 | 恢复的会话必须重新经过内核授权 | 内核保存会话 id | M |
| 分叉会话和旁聊 `fork-side-chat` | Claude Code（`/fork`、`/btw`）、Orca | `forkSession` | 缺 | P2 | 同上 | — | M |
| 系统通知（需要审批、任务完成）`notifications` | Claude Code 桌面、Orca | hook `Notification` | 缺 | P2 | 通知里不放代码内容 | Tauri 通知 | S |
| 图片和文件附件 `attachments` | Claude Code、Orca | `SDKUserMessage` 的图片内容块 | 缺 | P2 | 文件由内核读取，按策略处理 | — | M |
| 用户自配 MCP 服务器 `user-mcp` | Claude Code、Orca | `Options.mcpServers` | 缺（只有内置的 ade） | P2 | 外部进程：需要内核托管并限制出口；调用本来就要问用户 | 内核托管 | L |
| 定时和自动化运行 `scheduled-runs` | Claude Code 桌面（定时任务）、Orca（automations） | — | 缺 | P2 | 无人值守，只能沿用流水线的拒绝规则 | 内核调度 | M |
| 持续运行直到达成目标（/goal）`goal-mode` | Claude Code | — | 缺 | P2 | 必须有内核预算 | — | M |
| 多次尝试对比（best-of-n）`best-of-n` | Conductor | — | 部分（定稿自查更正）：流水线已有二选一（best-of-2，`lane_b`，pipeline.rs:342、1109-1113、1261；界面 src/views/Compare.tsx）；普通任务和 n>2 没有 | P2 | — | 普通任务复用流水线的二选一 | L |
| 操作系统级沙箱 `os-sandbox` | Claude Code（沙箱）、Codex | — | 缺（`app_start` 记录 `sandbox: none`） | P2 | 纵深防御 | 项目已决定延后 | L |
| 审计链加密钥 `audit-keyed` | — | — | 部分：sha256 链不带密钥 | P2 | 能写这个文件的人可以重算整条链 | HMAC（密钥用 DPAPI 保护）或外部锚定 | S |
| 任务令牌只给主机用，子进程环境去敏 `token-binding` | Claude Code | env `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` | 缺 | P2 | 同机其他进程拿到令牌就能调用网关 | 绑定令牌或剥离环境变量 | M |
| 提交、推送、PR 流程 `git-ship` | Orca、Claude Code（`/ship`） | — | 缺（只能查看变更） | P2 | push 需要出口和凭据策略 | 内核用加固过的 git | M |
| 内置终端和编辑器窗格 `terminal-editor` | Orca、Claude Code 桌面 | — | 缺 | P2 | 用户的终端不经过策略，必须和 agent 分开 | — | M |
| 跳过权限 `bypass-permissions` | Claude Code、Orca（Full access） | `permissionMode: 'bypassPermissions'` | 不做 | no | 违反“内核决定每次调用”：不再调用 canUseTool，ask 到不了用户 | — | — |
| 自动模式（分类器代批）`auto-mode` | Claude Code、Orca（Approve for me）、Codex | `permissionMode: 'auto'`、`askWhenAutoModeCannotCheck` | 不做 | no | 由模型而不是内核或用户批准；API key 加自定义网关时分类器不可用 | — | — |
| SDK 计划模式 `sdk-plan-mode` | Claude Code、Orca（计划卡） | `permissionMode: 'plan'`、`EnterPlanMode`/`ExitPlanMode`、`Settings.useAutoModeDuringPlan`、`Options.askWhenAutoModeCannotCheck` | 不做 | no | 会话以 plan 模式启动时 Bash 全部失败（实测，probe:114-116）；模型中途自己进入后是否同样失败，未核实；应用已经有只读角色和计划提案 | 禁用 EnterPlanMode/ExitPlanMode（见 3.8） | — |
| 仓库/用户的 Claude 配置、插件、钩子、mods `repo-config` | Claude Code、Orca | `settingSources`、`plugins` | 不做 | no | 违反 `settingSources: []`：仓库内容能加钩子和放宽权限 | — | — |
| 富内容渲染（MCP Apps、artifacts、HTML）`rich-output` | Claude Code、Orca | — | 不做 | no | 违反“模型输出只按纯文本显示” | — | — |
| 云端会话、Remote Control、手机端、ultraplan/ultrareview `cloud-remote` | Claude Code、Orca | — | 不做 | no | 违反本地运行和 key 托管 | — | — |
| 需要 claude.ai 账号的功能（订阅用量、语音、Advisor）`claude-account` | Claude Code | — | 不做 | no | 只用 API key；Advisor 据 sweep 将于 2027-01-05 废弃（未验证） | — | — |
| 电脑操控和 agent 控制的浏览器 `computer-use` | Claude Code、Orca | — | 不做 | no | 策略没法逐个判定像素级操作，出口控制失效 | — | — |
| agent 不持有真 key（每任务令牌，由网关换成真 key）`key-isolation` | — | env `ANTHROPIC_API_KEY`/`ANTHROPIC_BASE_URL` | 有 | done | 核心保证 | — | — |
| 网络出口白名单（代理）`egress-allowlist` | Claude Code（沙箱网络） | env `HTTPS_PROXY` | 有 | done | — | — | — |
| PreToolUse 闸门（内核决定每次调用）`pretooluse-gate` | Claude Code（hooks） | hook `PreToolUse`，`onFailure:'block'` | 有（身份转发见 P0） | done | — | — | — |
| 设置隔离 `settings-isolation` | — | `settingSources: []`、`CLAUDE_CONFIG_DIR` | 有 | done | — | — | — |
| 关闭遥测和非必要流量 `telemetry-off` | — | env `DISABLE_TELEMETRY` 等 | 有 | done | — | — | — |
| 审计日志和校验 `audit-log` | — | — | 有（密钥问题见 P2） | done | — | — | — |
| 记忆（需人工审核）`memory-review` | Claude Code（自动记忆，没有审核） | — | 有 | done | — | — | — |
| 检查作为工具（run_check）`checks-as-tools` | — | `createSdkMcpServer` | 有 | done | — | — | — |
| 角色（只收窄）`roles` | Claude Code（子 agent 定义） | — | 有 | done | — | — | — |
| 受保护路径（写入要批准）`protected-paths` | Claude Code（deny 规则） | — | 有（读取见 P1） | done | — | — | — |
| 变更查看 `diff-review` | Claude Code 桌面、Orca | — | 有 | done | — | — | — |
| 流水线（计划、实现、测试、评审；提交后封存，无人值守和网页污染时自动拒绝）`pipeline` | Orca（编排，无预算） | — | 有 | done | — | — | — |
| 计划和阶段闸门 `plan-gates` | — | — | 有 | done | — | — | — |
| 步数和花费上限（客户端）`turn-cost-caps` | Claude Code | `maxTurns`、`maxBudgetUsd` | 有（内核侧计量见 P0） | done | — | — | — |
| 启动时选服务商和模型（含 Anthropic/OpenAI 格式第三方）`model-provider-pick` | Claude Code、Orca | `model`、别名 env | 有 | done | — | — | — |
| 运行中追加消息 `steer-messages` | Claude Code（排队）、Orca | 流式输入 | 有 | done | — | — | — |
| 网页工具开关和审批 `web-toggle` | Claude Code | `disallowedTools` | 有 | done | — | — | — |
| 防截屏 `capture-exclusion` | — | — | 有 | done | — | — | — |
| 结束任务 `stop-task` | 全部 | `AbortController` | 有 | done | — | — | — |

主要本地证据（按表中顺序）：
- effort、thinking 和 ultracode 没有接：main.ts:29-62、543-555。
- 网关原样转发：gateway.rs:511-527；OpenAI 路由丢字段：openai.rs:55-159。
- 闸门没转发身份：main.ts:519-531、555；lib.rs:1272-1276。
- 工具清单过时：policy.rs:31、228，probe:78-82。
- 技能命令看不到：sdk.d.ts:3094-3120。
- AskUserQuestion 拿不到答案：probe:105。
- 结束任务就是 abort：main.ts:385-393。
- 网关只记字节：gateway.rs:503-506；花费上限在主机：main.ts:548。
- 普通任务在项目根目录：lib.rs:356。
- 记录目录不清理：lib.rs:1024-1032（运行时代码里没有删除）。
- 项目内读取一律允许：policy.rs:136-137。
- 网关不查模型：gateway.rs:468-508。
- Job 对象失败被吞掉：lib.rs:1171。
- 审计链不带密钥：audit.rs:1-5、37。
- 防截屏：src-tauri/src/main.rs:249-266。
- 流水线二选一：pipeline.rs:342、1109-1113、1261；src/views/Compare.tsx。
- 说明：src/ 下的界面文件在 19:09 又被另一个构建改过，界面行号以那之后为准（例如编辑器的芯片在 Home.tsx:247、上限面板在 :316，任务头部的“停止”在 Task.tsx:79）；main.ts、lib.rs、policy.rs、gateway.rs、openai.rs 在本文写成之后没有变动。

## 3. P0 设计草案（3.8 核实后降为 P1，设计保留在原处）

### 3.0 共用：内核到主机的控制通道

主机 stdin 现在有 `permission_response`、`user_message`、`rpc_result`、`stop` 四种消息（main.ts:360-389）。新增：

```
内核 → 主机  {type:'control', id, op, value}
  op ∈ set_effort | set_fast | set_ultracode | set_model | interrupt | stop_subtask | context_usage
主机 → 内核  {type:'control_result', id, ok, error?, data?}
```

- 主机只执行内核发来的、已经校验过的值。`applyFlagSettings` 如果遇到会让 Claude Code 丢弃整层设置的值，会整次拒绝（sdk.d.ts:3527-3531），所以主机要 catch 并回报。
- 运行中修改都从下一轮生效（probe:130-133），界面写“下一轮起生效”。
- 限制类设置（强度上限、禁用项）要放在 `query()` 的启动选项里，不要等启动后再用 `applyFlagSettings`：会话可能在处理这个请求之前就开始干活（sdk.d.ts:2569-2571）。
- 内联 `settings` 默认走命令行参数，本机其他用户能看到；可设 `settingsDelivery: 'initialize'` 改走 stdin（需要 Claude Code 2.1.327 以上，内置的符合；sdk.d.ts:2556-2583）。`settings` 里不放任何凭据。
- 内核写审计 `task_control {task_id, op, from, to, by}`，并发出任务状态事件。界面以内核的记录为准，因为 SDK 会话里 `init.effort` 一直是空的（probe:138）。
- 闸门额外转发 hook 输入里的 `agent_id`、`agent_type`、`effort.level`、`model`（sdk.d.ts:205-222）。这样内核能知道每次调用实际用的强度（模型不支持时会被静默降级）和模型；如果和内核记录的不一致，写 `invariant_violation`。

### 3.1 思考强度和强度上限（`effort-level`、`effort-cap`）

主机
- `Config` 加 `effort?: 'low'|'medium'|'high'|'xhigh'|'max'|null`，null 表示模型默认。
- `query({ ..., effort: cfg.effort ?? undefined })`（sdk.d.ts:2141）。
- 同时在启动选项里设 `settings: { maxEffortLevel: <内核给的上限> }`。它在任何设置来源都生效、多个来源取最低值（sdk.d.ts:10797），SDK 和模型菜单就不会选出超限的档。但它只在客户端钳制，管不到 `CLAUDE_CODE_EXTRA_BODY`，主机本身也不可信，所以权威钳制仍在网关（见下）。不用 `managedSettings`：机器上有 IT 托管层时它默认整个被丢弃，而且只保留“收紧”类的键，是否保留 `maxEffortLevel` 类型说明里没写（sdk.d.ts:2514-2528）。
- 运行中调用 `q.applyFlagSettings({ effortLevel, ultracode: <当前值> })`。必须同时带 `ultracode` 键，否则改强度会顺带关掉 ultracode（sdk.d.ts:3533-3536）。`'max'` 只在当前会话有效，模型不支持时按 `high` 运行（sdk.d.ts:3538-3542）。
- 不设 `CLAUDE_CODE_EFFORT_LEVEL`：它的优先级高于会话内修改，设了以后运行中改不动（据 sweep，https://code.claude.com/docs/en/model-config）。
- 第三方仍设 `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`（main.ts:441）。因此对第三方来说，中途改强度是请求顶层字段的变化，可能让提示词缓存失效（据 sweep，https://code.claude.com/docs/en/llm-gateway-protocol）。

内核
- `NewTask.effort`；角色加 `default_effort`、`max_effort`；流水线每个阶段可以有默认强度；计划阶段可以设上限。
- 有效值 = min(请求值, 角色上限, 阶段上限, 全局上限)，只降不升。在 `build_manifest`（lib.rs:342）里算出来写进 manifest，并记入 `task_start` 审计。
- 运行中修改也先经过同一个 min 再下发；超过上限的请求直接拒绝并给出原因。
- 无人值守的流水线阶段，运行中不能调高。

网关（防不可信主机，也防 `CLAUDE_CODE_EXTRA_BODY`）
- `/v1/messages` 的请求体按 JSON 解析（现在是原样转发，gateway.rs:511-527）。把 `output_config.effort` 钳到任务的 `max_effort`；中途改强度时出现的 role:'system' 条目里的 effort 也一样钳。实际值记入 `NetEvent::Model`。
- 请求体解析失败就拒绝，不转发。
- 重新序列化时保持字段顺序（serde_json 的 preserve_order）。这一点会不会影响缓存命中，未验证。
- 各服务商怎么处理见 3.5。

界面
- 编辑器的芯片行（Home.tsx:247 一带，19:09 版本）加“强度”芯片。分段控件只列当前模型支持的档位（3.4）；超过角色上限的档位置灰并说明原因；默认显示“默认（中）”。
- 角色页加“默认强度/最高强度”。流水线启动页显示每个阶段继承来的强度，只能往下调。
- 任务视图头部显示当前强度，下拉可以改；时间线里插一条“强度 中 → 高（第 N 轮起）”。

测试（ade/tests 下的假模型服务器）
- 让 `fake-anthropic.mjs` 记录请求体，e2e 断言：
  - 选 `xhigh`，请求里 `output_config.effort == 'xhigh'`；
  - 运行中改成 `low`，下一次请求就是 `low`；
  - 角色上限 `medium`、请求 `max`，线上是 `medium`，审计里有 `task_control`。
- 网关单元测试：请求体 `output_config.effort:'max'`、任务上限 `high`，转发出去是 `high`；非 JSON 的请求体被拒绝。
- e2e：主机 env 里塞 `CLAUDE_CODE_EXTRA_BODY={"output_config":{"effort":"max"}}`（模拟被攻破的主机），上限 `medium`，假服务器收到的仍是 `medium`。项目新加的 tests/probe-controls-b.mjs 的 X_body 组正在测 EXTRA_BODY 怎么并进请求，可以复用。
- `fake-openai.mjs` 断言 `reasoning_effort` 的映射，以及不支持的服务商不发这个字段（3.5）。

### 3.2 思考模式和思考显示（`thinking-mode`、`thinking-display`）

主机
- `Config.thinking?: 'adaptive' | 'off' | {budgetTokens}`，默认 `{type:'adaptive', display:'summarized'}`（sdk.d.ts:2134、11617）。API 在 Opus 4.7 以后和 5.x 上默认是 `omitted`，不设 `summarized` 就拿不到思考文本（据 sweep，https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration）。
- “关闭”只在 `supportsAdaptiveThinking === false` 或服务商能力表允许时出现。探测里，`disabled` 对测试用的模型没有效果（probe:124）。`budgetTokens` 只对老模型有意义。
- `translate()`（main.ts:455-495）新增三种事件：
  - assistant 的 `thinking` 块 → `{kind:'thinking', text, sub, agentId}`；
  - `redacted_thinking` → `{kind:'thinking', redacted:true}`；
  - `system/thinking_tokens`（sdk.d.ts:7544）→ token 计数。
- 思考模式在任务启动时确定，运行中只改强度：SDK 能在运行中改思考的接口 `setMaxThinkingTokens` 已弃用（sdk.d.ts:3510）。

内核
- 思考文本写进任务记录，单条超长就截断；审计只记长度，不记正文。
- manifest 里记录思考设置。

网关
- Anthropic 一方原样透传，thinking 块带 signature 原样往返。
- 第三方见 3.5。

界面
- 可折叠的“思考”块，默认折叠，显示 token 数。
- 按纯文本显示：等宽字体、`white-space: pre-wrap`，不解析 Markdown 或 HTML。
- 子 agent 的思考带 agent 标签。

测试
- `fake-anthropic.mjs` 流式返回一个 thinking 块，文本里放一段 `<img onerror=...>`。断言主机发出了 thinking 事件；界面测试（和 ui-state.test.mjs 同类）断言它按纯文本显示。
- 断言请求里 `thinking.display == 'summarized'`。

### 3.3 快速模式（`fast-mode`）

主机
- 启动时 `query({ settings: { fastMode: true } })`，运行中 `q.applyFlagSettings({ fastMode })`（sdk.d.ts:10835、3544）。
- 应用设了 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`（main.ts:425）。文档说设了它，Claude Code 会跳过快速模式的可用性检查，没有缓存的检查结果时显示快速模式暂不可用，解决办法是再设 `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS=1`（https://code.claude.com/docs/en/fast-mode “Use fast mode behind proxies and LLM gateways”，核查时打开，2026-12-22）。但项目探测正是在这个条件下跑的：同一个变量（tests/probe-sdk-behavior.mjs:142）、非 Anthropic 格式的随机 key、自定义 base URL、每轮新的配置目录（没有缓存结果），结果仍是 `fast_mode_state:'on'`、`speed:'fast'`、带 beta `fast-mode-2026-02-01`（probe:127）。所以通过 SDK settings 打开快速模式并没有被这个变量挡住，先不加 SKIP 变量；真实环境里如果显示不可用再加。tests/probe-controls-b.mjs 的 F_ 组正在补测加 SKIP 变量的情形。
- 仍未验证：真实的 Anthropic API 经过网关时，是否接受这个组织的快速请求。
- 读 `init` 里的 `fast_mode_state`，用来显示冷却状态。

内核
- 只对 Anthropic 一方服务、且 `supportsFastMode` 为真的模型开放。
- 价格表里快速档单独计价（3.6）。
- 审计 `task_control op=set_fast`。

网关
- Anthropic 一方透传 `speed` 和 beta `fast-mode-2026-02-01`。
- Anthropic 兼容的第三方：去掉 `speed` 和这个 beta。
- OpenAI 路由本来就会丢掉（openai.rs:55-159）。

界面
- 编辑器加“快速”开关，不支持时置灰并写原因。
- 任务头部可以切换，并显示冷却状态。

测试
- `fake-anthropic.mjs` 断言 `speed:'fast'` 和 beta 头（对照 probe:127）。
- 第三方路由断言两者都被去掉了。

### 3.4 模型能力发现（`model-capabilities`）

主机
- 收到 `init` 后调用 `q.supportedModels()`（sdk.d.ts:3607），把每个模型的 `supportsEffort`、`supportedEffortLevels`、`supportsAdaptiveThinking`、`supportsFastMode`、`supportsAutoMode`（sdk.d.ts:1612-1628）发给内核。

内核
- 按服务商缓存能力。
- 第三方用手写的能力表（支持的档位、思考类型、上下文窗口、是否支持 `speed`），来源是各家文档（见 3.5）。
- 界面开任务前先读缓存；第一次还没有缓存时用保守默认，只显示“默认”。

界面
- 强度、思考、快速三个控件都按能力表渲染；不支持的写明原因。

测试
- 主机单元测试：模拟 `supportedModels()` 的返回值。
- 内核测试：缓存和校验。请求不支持的档位时，拒绝或降到支持的最高档。

### 3.5 网关按服务商处理强度和思考字段（`gateway-effort-translation`）

现状：Anthropic 路由原样转发请求体（gateway.rs:511-527）。OpenAI 路由丢掉 `thinking`、`output_config`、`speed`，不发 `reasoning_effort`，还丢掉服务商返回的推理内容（openai.rs:55-159；据 sweep）。

按三类处理：

1. **Anthropic 一方**：透传，只做 3.1 的钳制。
2. **Anthropic 兼容的第三方**（providers.ts 里的预设）：按能力表改写。
   - 规则：档位就近映射到“不高于任务上限”的最高可用档；不支持的字段去掉；`speed` 和不支持的 beta 也去掉。
   - 各家实际接受还是拒绝，在应用里没有验证过（probe:142）。上线前每家用真 key 各跑一次。
   - 已知情况（DeepSeek 一条经核查改正，其余据 sweep）：
     - DeepSeek：思考默认开启，默认强度 high。实际生效的档只有 low/high/max，但其他取值会被映射而不是拒绝：minimal/low→low，medium/high/xhigh→high，max/ultra→max。`adaptive` 当作 enabled，`budget_tokens` 被忽略（https://api-docs.deepseek.com/guides/anthropic_api、https://api-docs.deepseek.com/guides/thinking_mode，核查时打开，2026-12-22，页面没有更新日期）。所以网关可以原样透传，也可以按这张表先映射，好让界面显示实际生效的档。
     - Kimi：effort 接受 low/high/max；文档没写 thinking 的请求字段（https://platform.kimi.ai/docs/api/messages.md）。
     - 智谱 GLM：effort 接受 low/high/max；GLM-5.4/5.3 不接受 thinking disabled（https://docs.bigmodel.cn/cn/coding-plan/latest-model.md）。
     - MiniMax：effort 从 low 到 max 都接受（https://platform.minimax.io/docs/api-reference/text-anthropic-api.md）。
     - 通义 DashScope：按模型而定（https://help.aliyun.com/en/model-studio/anthropic-api-messages）。
     - OpenRouter：原样接受 thinking 和 output_config（https://openrouter.ai/docs/api/api-reference/anthropic-messages/create-a-message）。
3. **OpenAI 格式**：
   - `output_config.effort` 映射成 Chat Completions 的 `reasoning_effort`，取值查服务商/模型表；思考关闭时发 `reasoning_effort:'none'`（只在支持时）；不支持就不发。
   - OpenAI 的取值随模型和接口而变，可能有 none、minimal、low、medium、high、xhigh、max，最高一档是 xhigh 之上的 max；每个模型只支持其中一部分。例如 gpt-6.3-astra 在 Chat Completions 上接受 low/medium/high/xhigh，可能以 400 `unsupported_value` 拒绝 max，而 Responses 接受 max；GPT-6 Astra 不支持 none；GPT-6.1 Sol 既不支持 none 也不支持 minimal；GPT-6.2 Astra 和 Sol 拒绝 none。另有独立的 `reasoning.mode`（standard/pro）和中途改强度用的 `configuration_update`（https://developers.openai.com/api/docs/guides/reasoning.md，核查时打开，2026-12-22）。
   - 所以映射表要按“服务商 × 模型 × 接口”维护：发送前校验，不支持的取值降到支持的最高档（不超过任务上限），不认识的模型不发这个字段。
   - Azure 上 GPT-6 带工具调用时，对 reasoning_effort 的取值有限制（据 sweep，https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/reasoning）。
   - Gemini 是 minimal 到 xhigh；Groq、Mistral、xAI 按模型而定（据 sweep）。
   - 推理内容的回传是 P1（`reasoning-roundtrip`）。

测试
- 网关单元测试：每类服务商一个请求样例，断言改写后的请求体。
- `fake-openai.mjs` 断言 `reasoning_effort`；对只在 Chat Completions 上支持到 xhigh 的模型，请求 `max` 时发出去的是 `xhigh`；假服务器对不支持的取值回 400 `unsupported_value`，断言网关不会发出这种请求。

### 3.6 内核侧计量和硬上限（`server-spend-meter`）

现状
- `maxBudgetUsd` 由主机里的 SDK 执行（main.ts:548），而内核的注释明确说主机不可信（lib.rs:1248-1250）。
- 网关事件只有字节数、状态码和耗时（gateway.rs:503-506）。
- Claude Code 不知道第三方模型的价格，上限可能永远不会触发（据 sweep）。
- 价格表能交给 Claude Code，但不是经过 settings：`modelPricing` 在 user/project/local/--settings 里都被忽略，只认托管设置，或者在没有托管来源设置它时，由“管理模型服务的宿主应用”提供（sdk.d.ts:8447）。按文档，宿主应用要设 env `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`，再通过 SDK 的 `managedSettings` 传价格表，需要 Claude Code 2.1.246 以上（https://code.claude.com/docs/en/settings-reference，核查时打开，2026-12-22；内置的是 2.1.353）。主机目前两样都没设（main.ts:397-445、534-566）。
  - 未验证：这个 env 对应用的网关和鉴权配置有什么副作用。CLI 二进制里的提示说，设了它之后，来自 settings 的服务商和鉴权配置不再生效。要先跑一次探测。
  - 机器上有 IT 托管层时，`managedSettings` 默认整个被丢弃（sdk.d.ts:2514-2528）。
  - 就算能用，它也只是让不可信主机里的估算更准，不能代替下面的内核计量。

网关
- 从响应里解析 usage：
  - Anthropic SSE 的 `message_start` 和 `message_delta`：input/output token、缓存读写 token、`speed`；
  - OpenAI 的 usage（流式时要加 `stream_options.include_usage`）。
- 按任务累计，按价格表折算。价格表 = Claude 默认价格 + 用户给第三方填的价格。
- 超过任务上限后，后续的 `/v1/messages` 一律返回错误；内核停止任务并写审计 `budget_exceeded`。
- 按 `x-claude-code-agent-id` 分 agent 记账（probe:95）。

内核和界面
- 任务卡同时显示网关计量（权威）和 SDK 估算。
- 第三方没填价格时，用 token 上限代替 USD 上限。

测试
- 假服务器返回已知的 usage，断言内核累计值正确。
- 超过上限后，下一次请求被拒、任务停止。

### 3.7 子 agent 和工作流 agent 的身份（`agent-identity`）

主机
- 闸门（main.ts:519-531）转发 hook 输入里的 `agent_id`、`agent_type`（sdk.d.ts:205-209）。
- `canUseTool`（main.ts:555）改为同时读取 `agentID`、`decisionReason`、`blockedPath`、`title`（sdk.d.ts:270-347），一并发给内核。

内核
- `permission_request` 解析这些字段（lib.rs:1272-1276 现在没读），写进 `tool_decision` 审计和 `UiEvent::Permission`。
- 网关把 `x-claude-code-agent-id` 记进 `NetEvent::Model`，转发给第三方之前去掉。

界面
- 审批卡和步骤上显示“子 agent：Explore · a1b2”；工作流 agent 显示所属工作流的名字。

测试
- 沿用 tests/probe-permission-path.mjs 的做法：假模型触发一次 `Agent` 调用，断言审计里子 agent 的读取带 `agent_id`。

### 3.8 策略工具清单（`policy-tool-catalog`，核实后降为 P1）

降级原因：原来列为 P0 的主要理由是“模型自己进计划模式后 shell 全部失效”，核查结论是未核实（见下面“计划模式”一段）。其余问题基本不会放行任何调用：未知工具一律问用户，无人值守和看过网页的阶段自动拒绝（policy.rs:228-258）；唯一被自动放行的是 `ExitPlanMode`，而应用不用计划模式。唯一需要先做的 `Workflow` 条目已并入 3.12。下面的设计保留在这里供 P1 实施。

现状
- `SAFE_TOOLS` 里还有已经不存在的 `TodoWrite`、`BashOutput`、`KillShell`（policy.rs:31）。
- 探测列出的 25 个内置工具里，`Workflow`、`SendMessage`、`Cron*`、`ScheduleWakeup`、`EnterWorktree`、`Monitor` 都落到“未知工具，问用户”（policy.rs:228；probe:78-82）。
- `ExitPlanMode` 在 `SAFE_TOOLS` 里，会被自动允许。

改法
- 主机的 `disallowedTools` 加上 `EnterPlanMode`、`ExitPlanMode`、`EnterWorktree`、`ExitWorktree`、`CronCreate`、`CronDelete`、`CronList`、`ScheduleWakeup`、`SendMessage`、`ListAgents`；ultracode 关闭时再加 `Workflow`。这样模型根本看不到这些工具。
- 主机不可信，所以内核也要明确拒绝它们。
- 其余工具：
  - `Monitor` 按 shell 处理，因为它会运行命令（入参字段名未验证）；
  - `Workflow` 见 3.12，`AskUserQuestion` 见 3.10；
  - `Skill` 问用户；
  - `ReportFindings` 允许；
  - 从 `SAFE_TOOLS` 里删掉过时的名字。
- 加一个测试：遍历 25 个内置工具名，断言每个都有明确的决定，不再出现“未知工具”。

计划模式（未核实）
- 实测过的只有“会话以 plan 模式启动”这一种：Bash 以 `auto_mode_unchecked` 失败（probe:114-116；tests/probe-sdk-behavior.mjs:300）。探测的 M 轮里 `EnterPlanMode` 是最后一步（tests/probe-sdk-behavior.mjs:293），进入成功，但之后没有再调用 Bash。所以“模型中途自己进入计划模式后 shell 全部失效”是推论，没有观测到。SDK 的 `Settings.useAutoModeDuringPlan` 默认为 true（sdk.d.ts:11160-11162），支持这个推论。
- 今天 `EnterPlanMode` 落到“未知工具，问用户”（policy.rs:228）：没有用户同意，模型进不了计划模式；无人值守阶段会被自动拒绝。
- 禁用 `EnterPlanMode` 不是唯一的修法：`Options.askWhenAutoModeCannotCheck`（sdk.d.ts:2025-2032）会把这类调用交给 canUseTool（也就是交给内核），而不是直接拒绝；把 `useAutoModeDuringPlan` 设为 false 也许也行（未测）。本应用不用 SDK 计划模式，所以仍建议直接禁用，最省事。
- tests/probe-controls-a.mjs（另一个构建 19:15 新加）的 T 组在测 `disallowedTools` 能不能把这些工具从模型那里拿掉，结果还没写进 docs。

### 3.9 技能内嵌 shell 命令（`skill-shell-gate`）

为什么需要
- 类型注释写明，这类命令不对应记录里的任何工具调用（sdk.d.ts:3094-3120），所以 PreToolUse 闸门看不到。
- 探测确认有 16 个内置技能（probe:80）。
- `disableSkillShellExecution` 只管用户、项目和插件来源的技能（sdk.d.ts:8815-8818），管不到内置技能。

主机
- 注册 `hooks.PreSkillShellCommand`（`onFailure:'block'`），把 `{tool_name, command, command_name, invoked_by}` 当作 `Bash` 交给内核决定。
- 这条路径后面没有 canUseTool 兜底。内核返回 ask 时由钩子等用户回复，超时就拒绝。
- 同时设 `settings.disableSkillShellExecution: true`。
- 另外可以用 `Options.skills` 只开放角色需要的技能：没列出的技能对模型隐藏，Skill 工具也拒绝调用，但技能文件仍能被 Read/Bash 读到（sdk.d.ts:2603-2624）。`skills: []` 是否等于全部关闭，未验证；tests/probe-controls-a.mjs 的 S 组（技能的列出、移除方法、直接输入 /name、PreSkillShellCommand）正在测。

测试
- 假模型调用一个带 shell 的内置技能，断言内核收到了请求，拒绝时命令没有执行。哪些内置技能带 shell 还没确认，要先列出来。

### 3.10 AskUserQuestion 问答卡（`ask-user-question`）

主机
- `canUseTool` 收到 `AskUserQuestion` 时，向内核发一个 `question` 请求，带上问题和选项。
- 内核把用户的答案发回来后，主机返回 `{behavior:'allow', updatedInput:{...input, answers}}`（`updatedInput` 见 sdk.d.ts:2849、2863）。`answers` 的确切结构未验证，先用探测脚本确认。

内核
- `AskUserQuestion` 一律交给用户。
- 无人值守的阶段直接拒绝，并告诉模型“没人能回答，请自己决定并在提交里说明”。
- 审计只记答案的长度和选中的选项 id。

界面
- 问题卡，选项按纯文本显示，可以附自由文本。

测试
- 假模型发出 AskUserQuestion，e2e 作答，断言下一次请求的 tool_result 里有所选的答案。

### 3.11 打断（`interrupt`）

主机
- 收到 `{type:'control', op:'interrupt'}` 时调用 `q.interrupt()`（sdk.d.ts:3440）。返回值里的 `still_queued` 列出仍会执行的排队消息，转给界面。
- 任务不结束，用户可以接着发消息。

内核
- 审计 `task_interrupted`；挂着的审批卡全部作废。

界面
- 任务头部的“打断”（Esc）和“结束任务”分成两个按钮。

测试
- 假服务器慢慢地流式返回，中途打断，断言主机进程还在；再发一条消息，会产生新的请求。

### 3.12 ultracode（先回答 Q3，再给设计）

**Q3 的结论**（细节见第 4 节）
- 子 agent 和工作流 agent 的每次工具调用都经过 PreToolUse 钩子。钩子输入带 `agent_id`，工作流 agent 的 `agent_type` 是 `workflow-subagent`。需要权限的调用还会带着 `agentID` 到 canUseTool。
- 钩子返回 deny 能拦住；返回 ask 会带着 `agentID` 走 canUseTool（probe:29-37、88-97）。
- 应用的闸门已经在了（main.ts:519-531、lib.rs:1278-1317），所以工作流里的读取和只读命令也由内核决定。
- 还缺四样：身份转发（3.7）、Workflow 的策略条目（并入本节，见“内核”）、技能 shell 的闸门（3.9）、内核侧预算（3.6）。补上之后，ultracode 不会让任何调用绕过策略。

**ultracode 在本应用里是什么**
- 每个任务一个开关“多 agent 编排（ultracode）”。打开就是设 `Settings.ultracode = true`：Claude 遇到实质性的任务，会自己写工作流脚本，并行派出多个 agent（据 sweep，https://code.claude.com/docs/en/workflows）。
- 它不是强度的一档，开关不改强度。Claude Code 从 2.1.284 起把 ultracode 改成 `/effort` 里的独立开关，不再强制 xhigh，在任何强度下都能开（changelog 2.1.284，https://code.claude.com/docs/en/changelog）；只有启动参数 `claude --effort ultracode`（以及文档里的 SDK 值 `effortLevel:"ultracode"`）会同时设成 xhigh。SDK 的 `applyFlagSettings({ultracode})` 也不动强度（sdk.d.ts:3533-3536）。本应用一样：打开时强度保持不变。
- 前提：要开启 workflows，模型要支持 xhigh；不支持 xhigh 的模型不提供这个开关（changelog 2.1.160；sdk.d.ts:10820-10823）。

主机
- 启动：`query({ settings: { ultracode: true, workflowKeywordTriggerEnabled: false, workflowSizeGuideline: <角色设定> } })`，env 设 `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS=<内核给的并发上限>`。关闭时 `disallowedTools` 里放 `Workflow`。
- 运行中：`q.applyFlagSettings({ ultracode: true|false })`，强度保持不变（sdk.d.ts:3533-3536；probe:133）。
- 关键词触发要关掉。主机发出的用户消息没有 `origin`，会被当作非人类来源（sdk.d.ts:6488-6490），所以现在关键词本来就不会触发；仍然显式设成 false，免得以后加上 `origin` 后，网页内容里出现的“ultracode”触发工作流。
- 转发 `task_started`（`task_type: local_workflow`、`workflow_name`）、`task_progress`、`task_notification`（sdk.d.ts:7364-7457；probe:94）。单个工作流可以用 `q.stopTask(taskId)` 停止（sdk.d.ts:3849）。

内核
- manifest 加 `tools.workflows: bool` 和 `limits.max_agents`；能不能开由角色决定。看过网页内容的阶段和无人值守的阶段不开放（沿用 policy.rs:240-258 的拒绝逻辑）。
- 策略：在 policy.rs 里给 `Workflow` 加明确条目（原属 3.8，今天落到 policy.rs:228 的“未知工具”）。开关打开时走 ask，审批卡显示工作流名，用户也可以选“本任务内允许”（P1 的规则）；开关关闭时拒绝，主机同时把它放进 `disallowedTools`。
- 预算：3.6 的网关计量是硬上限；工作流 agent 的请求按 `x-claude-code-agent-id` 分账，超出就停。
  - 工作流运行时的通用限制（不是 ultracode 特有的，https://code.claude.com/docs/en/workflows，核查时打开）：并发默认 16，CPU 少的机器更低，可用 `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` 设为 1–256（2.1.269 起，changelog）；每次运行最多 1000 次 `agent()` 调用；`parallel`/`pipeline` 每次最多 4096 项（据 sweep，web-notes.md:21，未逐字核对）。
  - 打开 ultracode 后：“大型工作流”提醒（超过 25 个 agent 或 150 万 token）不再出现；Agent 工具的会话级并发子 agent 上限不再执行；auto 模式下第一次启动工作流前也不再询问（本应用不用 auto 模式）。
  - 所以花费上限只能靠内核。
- 审计：`workflow_started`、`workflow_progress`、`workflow_finished`，带 agent id 列表和 token 数。

网关
- 工作流的请求和主线程用同一个任务令牌；按 agent 头分账，然后剥离这个头。
- 第三方模型能不能开 ultracode：要求开启了 workflows，模型也要支持 ultracode（sdk.d.ts:10820-10823 原话）；“支持”具体指支持 xhigh（changelog 2.1.160；workflows 文档）。第三方模型 ID 下是否可用，未验证，默认只对 Claude 模型显示。

界面
- 强度控件旁边放一个独立的“ultracode”开关，打开时不改强度。Claude Code 的 CLI 把它放在 `/effort` 里（按 Tab），VS Code 放在模型菜单的 Effort 下面；官方的桌面版文档没有提到 ultracode，只有一个用户提交的 issue（anthropics/claude-code#117532，2026-12-15）说桌面版的模型菜单里有单独的 Ultracode 开关，官方文档没有证实。Orca 先做成了强度预设（https://github.com/stablyai/orca/pull/38010），后续正在改成任何强度下都能开的开关（据 sweep，issue #40461）。
- 模型不支持 xhigh 时开关置灰并写明原因。
- 开关旁写明“会并行运行多个 agent，花费明显增加”。
- 角色有默认值；流水线阶段默认关闭。
- 任务视图里加工作流卡：agent 列表、进度、单独停止。

测试
- 线上：打开后，请求的消息里有 ultracode 说明块，关闭后没有（对照 probe:128）；运行中打开后强度不变。
- 策略单元测试：开关关闭、无人值守、看过网页内容时，`Workflow` 被拒；打开时是 ask，原因里写工作流名，不再是“未知工具 Workflow”。
- 启动时打开 ultracode，请求里的 `output_config.effort` 仍是任务设定的强度，不会被抬到 xhigh。
- e2e：用和 `fake-pipeline.mjs` 同类的假服务器返回一个 Workflow 调用，断言审计里工作流 agent 的读取带 `agent_id` 和 `agent_type=workflow-subagent`。
- 预算测试：累计 token 超过上限后，请求被拒、任务停止。

## 4. 关键问题

**Q0：没有思考强度和 ultracode，是不是疏忽？**

是。
- SDK 0.3.353 有这些接口（sdk.d.ts:2141、2134、3544、10823）。
- 项目自己的探测文档在同一天测出了它们的线上字段（probe:118-138）。
- 但代码没接：main.ts:29-62、543-555；`src/`、`crates/ade-core/src` 里都找不到 effort、thinking、ultracode。
- 之前的调研看的是界面趋势，没有对照 SDK 的选项面和对手的每任务控制。

**Q1：思考强度和思考：每任务怎么设、运行中怎么改、各模型有哪些档、有哪些 env、经过网关和第三方会怎样、线上是什么字段？**

- **每任务**：`Options.effort`（sdk.d.ts:2141，取值 low/medium/high/xhigh/max，sdk.d.ts:798）；`Options.thinking`（sdk.d.ts:2134；`ThinkingConfig` 在 sdk.d.ts:11623；`display` 在 11617、11638）。
- **运行中**：
  - `applyFlagSettings({effortLevel})`（sdk.d.ts:3544），下一轮生效（probe:131）。`'max'` 只在当前会话有效，模型不支持时按 high 运行；改强度时不带 `ultracode` 键会关掉 ultracode（sdk.d.ts:3533-3542）。
  - 思考没有未弃用的运行中接口（`setMaxThinkingTokens` 已弃用，sdk.d.ts:3510）。
- **各模型的档位**：看 `supportedModels()` 的 `supportedEffortLevels` 等字段（sdk.d.ts:1612-1628）。
  - 实测默认：Claude 模型 medium（probe:122），第三方模型名 high（probe:125）。
  - 文档里的默认值（据 sweep，https://code.claude.com/docs/en/model-config）：Fable 5.2、Opus 5.5 及以上、Sonnet 5.5 及以上、Haiku 5.5 为 medium；Opus 4.7 为 xhigh；其余为 high。
- **env**：`CLAUDE_CODE_EFFORT_LEVEL`（优先级最高，`auto` 表示不发送）、`CLAUDE_CODE_SUBAGENT_EFFORT`、`MAX_THINKING_TOKENS`、`CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING`、`CLAUDE_CODE_DISABLE_ULTRATHINK`。这些名字都在内置 CLI 里出现过（据 sweep 从可执行文件里提取的列表），各自的语义没有逐个验证。
- **网关和第三方**：
  - Anthropic 路由原样转发（gateway.rs:511-527）。
  - 第三方的 Anthropic 兼容接口会收到 adaptive 和 effort（probe:142）；各家接不接受，没有在应用里验证。
  - OpenAI 路由全部丢弃（openai.rs:55-159）。
- **线上字段**：
  - `thinking:{type:'adaptive'}` 加 `output_config:{effort}`（probe:122-126）。
  - 支持的模型上，中途改强度以 role:'system' 条目加 beta `mid-conversation-output-config-2026-07-01` 发送（据 sweep，https://platform.claude.com/docs/en/build-with-claude/effort-per-message）。第三方因为关了实验性 beta，改为顶层字段变化。
  - SDK 会话里 `init.effort` 一直是空的（probe:138）；hook 输入里的 `effort.level` 是本轮实际用的强度（sdk.d.ts:213-218）。

**Q2：ultracode 是什么，怎么开，需要什么前提，花费有什么边界？**

- **是什么**：会话设置 `Settings.ultracode`（sdk.d.ts:10820-10823）。打开后，Claude 遇到实质性的任务，会以当前强度编排动态的多 agent 工作流。它不是强度的一档（据 sweep，https://code.claude.com/docs/en/model-config）。
- **怎么开**：`Options.settings {ultracode:true}` 或 `applyFlagSettings({ultracode:true})`，强度不变（sdk.d.ts:3533-3536；probe:128、133）。文档提到的 `effortLevel:'ultracode'`（等于打开再加 xhigh）不在 0.3.353 的 `EffortLevel` 类型里（sdk.d.ts:798），所以用设置键。
- **前提**：
  - 要开启 workflows。`enableWorkflows` 按套餐决定默认值，API key 默认是开的（据 sweep）；探测也证实，API key 加自定义网关时工作流能跑（probe:88-97）。
  - 模型要支持 xhigh（changelog 2.1.160；https://code.claude.com/docs/en/workflows，核查时打开）。
- **花费边界**：
  - Claude Code 不设 token 上限。工作流运行时的通用限制：并发默认 16，CPU 少的机器更低，`CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` 可设 1–256（2.1.269 起），对所有工作流都适用，不是 ultracode 特有的；每次运行最多 1000 次 `agent()` 调用；`parallel`/`pipeline` 每次最多 4096 项（据 sweep，未逐字核对）。
  - 打开 ultracode 会关掉“大型工作流”提醒，也不再执行 Agent 工具的会话级并发子 agent 上限；auto 模式下第一次启动工作流前不再询问（https://code.claude.com/docs/en/workflows，核查时打开）。
  - 模型不支持 xhigh 或关了 workflows 时，ultracode 不可用。
  - `workflowSizeGuideline` 只是建议（sdk.d.ts:8807-8810）。
  - `maxBudgetUsd` 在不可信的主机里按 Claude 价格估算。
  - 所以必须有内核侧计量（3.6）。

**Q3：子 agent 和工作流 agent 的权限，和 canUseTool、agentID、钩子是什么关系？**

- **不加钩子时**：项目内读取、只读 Bash、派生 Agent、子 agent 的项目内读取，都不经过 canUseTool。只有读项目外和写文件，才带着 `agentID` 到 canUseTool（probe:20-30）。
- **加了 PreToolUse 钩子**：钩子能看到全部调用。子 agent 的调用带 `agent_id`；工作流 agent 的 `agent_type` 是 `workflow-subagent`（probe:29、89）。
  - deny 能拦住；
  - ask 会带着 agentID 走 canUseTool；
  - allow 会跳过 canUseTool；
  - 钩子抛错且设了 `onFailure:'block'` 时，调用被拦住（probe:33-38）。
- **应用现状**：闸门已经有了（main.ts:519-531；内核处理在 lib.rs:1278-1317）。但没有转发 `agent_id`/`agent_type`；canUseTool 只读了 `signal`、`blockedPath`、`toolUseID`（main.ts:555）。
- **例外**：
  - 技能内嵌的 shell 命令不是工具调用，PreToolUse 看不到，要用 `PreSkillShellCommand`（sdk.d.ts:3094-3120）。
  - `Skill` 传了不存在的名字时，会在钩子之前就失败（probe:108）。
- **时序和请求头**：子 agent 默认异步运行，审批可能在 `result` 之后才到（probe:65）。子 agent 的请求带 `x-claude-code-agent-id`（probe:95）。

**Q4：快速模式**

- **怎么开**：`Settings.fastMode`（sdk.d.ts:10835），通过 `Options.settings` 或 `applyFlagSettings` 设置。线上是 `speed:'fast'` 加 beta `fast-mode-2026-02-01`（probe:127）。
- **支持的模型**：Opus 5.5、Fable 5.2、Mythos 5.2 等；最多约 2.5 倍速，价格更高（据 sweep，https://platform.claude.com/docs/en/build-with-claude/fast-mode）。能力字段是 `ModelInfo.supportsFastMode`（sdk.d.ts:1624）。
- **本应用**：文档说设了 NONESSENTIAL_TRAFFIC 时 Claude Code 会跳过可用性检查，没有缓存结果就显示不可用，要再设 `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS=1`（https://code.claude.com/docs/en/fast-mode）。但项目探测在与主机一致的 env（同一个变量、非 Anthropic 格式的 key、自定义 base URL、每轮新配置目录）下，通过 SDK settings 打开快速模式并没有被挡住：请求带了 `speed:'fast'` 和 beta，`fast_mode_state` 为 `on`（tests/probe-sdk-behavior.mjs:142；probe:127）。仍不知道的是：真实的 Anthropic API 经网关时是否接受这个组织的快速请求。
- **其他路由**：OpenAI 路由会丢掉 `speed`；第三方没有这个功能，网关应该去掉它。
- **对手**：Orca 用 `applyFlagSettings({fastMode})` 实现，并按 `supportedModels` 判断是否显示（据 sweep，https://github.com/stablyai/orca/pull/20506）。

**Q5：权限模式能不能和 canUseTool 一起用？EnterPlanMode/ExitPlanMode 怎么办？**

- **SDK 的模式**：`PermissionMode` 有 default、acceptEdits、bypassPermissions、plan、dontAsk、auto 六种（sdk.d.ts:2833）。应用固定用 default（main.ts:544），审批策略都在内核里（auto_edit、只读角色）。
- **有闸门之后**：钩子的 allow/deny 就是最终结果，模式只影响 ask 怎么走。各模式的结论：
  - bypassPermissions 会跳过 canUseTool，内核的 ask 到不了用户，所以不做。
  - auto 由分类器代为批准，而且 API key 加自定义网关时分类器不可用（probe:114），所以不做。
  - 会话以 plan 模式启动时，Bash 以 `auto_mode_unchecked` 失败（实测，probe:114-116），所以不做。
  - acceptEdits 和内核的 auto_edit 功能重复，不需要。
  - dontAsk 的行为未验证。
- **EnterPlanMode/ExitPlanMode**：
  - EnterPlanMode 建议禁用。它本来不经过 canUseTool（probe:107），现在经过闸门落到“未知工具”，变成 ask（policy.rs:228）。“模型中途自己进入计划模式后 Bash 同样失败”未核实：探测里进入之后没有再调用 Bash（细节和替代修法见 3.8）。
  - ExitPlanMode 在 `SAFE_TOOLS` 里会被自动允许（policy.rs:31），应该移出来并禁用。
- **运行中改模式**：在内核里改 manifest（P1），不调用 `setPermissionMode`（sdk.d.ts:3452）。

**Q6：检查点和回退**

- **SDK**：`enableFileCheckpointing`（sdk.d.ts:1910）加 `rewindFiles(userMessageId, {dryRun})`（sdk.d.ts:3746）。
  - 需要用户消息的 uuid，而主机的 `userMessage` 没有 uuid（main.ts:310-311）。
  - 托管设置 `fileCheckpointingEnabled:false` 可以关掉它（sdk.d.ts:1908）。
  - Claude Code 文档写的限制（https://code.claude.com/docs/en/checkpointing#limitations，核查时打开，2026-12-22）：
    - 只被 Bash 改过的文件不跟踪，回退时原样不动；Claude 用自己的编辑工具改过的文件，回退时连之后 Bash 对它的修改也一起撤销。
    - 对 Claude 改过的文件，恢复代码会丢掉选定检查点之后你或其他会话对它做的修改，有丢数据的风险，文档建议先提交或复制；编辑工具没碰过的文件不受影响。
    - 子 agent 的修改通常不恢复（前台分叉的技能除外）；回合中途排队的消息没有自己的检查点；符号链接和硬链接路径恢复时跳过。
    - 每个开启一轮的提示词一个检查点，保留最近 100 个检查点的快照，约 30 天后清理。2.1.353 修了 /resume 之后 /rewind 覆盖或删除只有上一段对话改过的文件的问题（changelog）。
- **安全**：`rewindFiles` 由 SDK 直接写文件，不经过工具闸门；还可能丢掉用户之后的修改，也恢复不了子 agent（包括 ultracode 的工作流 agent）的修改。所以应该由内核用 git 快照来做。
- **应用现状**：流水线已经有检查点提交 `refs/ade/<run>`（worktree.rs:262、pipeline.rs:181）；普通任务直接在项目根目录运行（lib.rs:356），没有快照。
- **对手**：Orca 用分叉会话实现回退，可以选择连工作区文件一起回退（据 sweep，https://github.com/stablyai/orca/pull/30400、https://orca.dev/changelog/1-4-294）。

**Q7：上下文、花费、用量、限流**

- **SDK 提供的**：
  - `getContextUsage()`（sdk.d.ts:3630）：已用、最大、百分比、自动压缩阈值（probe:137）。
  - `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()`（sdk.d.ts:3650）：实验性；API key 会话没有套餐限额数据。
  - 结果消息里的 `total_cost_usd` 和 `modelUsage`。
  - 流事件：`rate_limit_event`（sdk.d.ts:6826）、`compact_boundary`（sdk.d.ts:4461）、`thinking_tokens`（sdk.d.ts:7544）。
- **应用现状**：
  - 显示 SDK 估算的花费和轮数（Task.tsx:72、160）。
  - 丢弃 rate_limit、compact、thinking_tokens 事件（main.ts:455-495）。
  - 网关只记字节数（gateway.rs:503-506）。
- **第三方的上下文窗口**：网关后面的未知模型 ID 会被当作 1M（据 sweep，https://code.claude.com/docs/en/llm-gateway-protocol）。应该按服务商设 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 和 `CLAUDE_CODE_AUTO_COMPACT_WINDOW`。

**Q8：运行中有哪些控制？**

- **Query 方法**（只在流式输入模式下可用）：`interrupt`（sdk.d.ts:3440）、`setPermissionMode`（3452）、`setModel`（3482）、`setMaxThinkingTokens`（3510，已弃用）、`applyFlagSettings`（3544）、`supportedModels`（3607）、`getContextUsage`（3630）、`rewindFiles`（3746）、`stopTask`（3849）。
- **用户消息字段**：可以带 `priority: 'now'|'next'|'later'` 和 `origin`（sdk.d.ts:7677-7679）。
- **生效时间**：
  - 探测：下一轮生效（probe:130-133）。
  - Claude Code 文档：模型从本轮的下一个请求起生效，强度从下一条消息起生效，快速模式从下一轮起生效（据 sweep，https://code.claude.com/docs/en/interactive-mode）。
- **应用现状**：主机只遍历消息（main.ts:568），一个运行中方法都没调用；内核发给主机的只有 stop、user_message、permission_response、rpc_result（main.ts:360-389）。

## 5. 不做 / 延后

**不做（与安全模型冲突）**
- `bypassPermissions`：违反“内核决定每次调用”。不再调用 canUseTool，内核的 ask 永远到不了用户。
- `auto` 模式：由分类器代替内核和用户批准，而且 API key 加自定义网关时分类器不可用（probe:114）。如果以后要做，只能做成“内核侧的审查模型只能收紧、不能放行”。
- SDK 计划模式和 `EnterPlanMode`/`ExitPlanMode`：会话以 plan 模式启动时 shell 全部失败（实测，probe:114-116），模型中途进入后是否同样失败未核实；应用已经有只读角色和计划提案。
- 仓库或用户的 Claude 配置、插件、钩子、mods、自定义输出风格：违反 `settingSources: []`，仓库内容能借此加钩子、放宽权限。
- 富内容渲染（MCP Apps、artifacts、执行 HTML/Markdown）：违反“模型输出只按纯文本显示”。
- 云端会话、Remote Control、手机端、ultraplan、ultrareview：违反本地运行和 key 托管（真 key 只在内核里）。
- 需要 claude.ai 账号的功能（订阅用量、语音、Advisor）：应用只用 API key。Advisor 据 sweep 将于 2027-01-05 废弃（未验证）。
- 电脑操控和 agent 控制的浏览器：策略没法逐个判定像素级操作，出口控制也会失效。
- 跨会话消息（`SendMessage`/`ListAgents`）：出站是把提示词送进用户其他会话的入口，在 P1 的工具清单里禁用；入站按 SDK 类型说明默认已拒收（sdk.d.ts:11140，未实测），P2 里再显式设为 refuse。

**延后（P2）**
- 操作系统沙箱：项目已经决定延后，现在 `app_start` 记录 `sandbox: none`。
- best-of-n：流水线已经有二选一（pipeline.rs:342；Compare.tsx），普通任务和 n>2 延后。
- 显式拒收跨会话消息（`cross-session-inbound`）：默认应已拒收，显式设置只是加固。
- 重启后恢复、分叉：恢复的会话必须重新经过内核授权，要先有会话保留策略（P1）。
- 定时运行、/goal：前提是内核侧计量（P0）已经落地。
- 用户自配 MCP 服务器：要由内核托管进程并限制出口。
- OpenAI Responses API、终端和编辑器窗格、提交和 PR 流程：价值有，但不影响启动和运行中控制。
- 审计链加密钥、任务令牌绑定：属于纵深防御；本机威胁模型下优先级低于 P0/P1。

## 6. 覆盖说明

**合并了哪些来源**
- 26 个分项调研：sdk-types-a、sdk-options、sdk-query、sdk-messages、sdk-settings-a、sdk-settings-b、sdk-tools、claude-code-cli、claude-code-desktop、orca、rivals-a、rivals-b、providers、app-inventory、fill-1-1 到 fill-1-6、fill-2-1 到 fill-2-6。共 2125 条、212 个答案，没有失败的分项。
- 合并方式：重复项合并；“谁有”取并集；本应用现状以 app-inventory 和实际搜过应用代码的分项为准。来源冲突的地方，我自己复核了。

**我这次亲自复核的本地文件**
- agent-host/main.ts（全文）、docs/policy-coverage-probe.md（全文）。
- policy.rs:21-31、118-260；lib.rs:342-360、1024-1044、1160-1330；gateway.rs:468-527；openai.rs（按字段搜索）；secrets.rs:1-12；audit.rs:1-37；worktree.rs:262；pipeline.rs:181。
- src-tauri/src/main.rs:249-266；src/api.ts:340-383；src/views/Home.tsx 和 Task.tsx（按字段搜索）；tests/ 目录清单。
- sdk.d.ts：文中引用的每个行号。
- 定稿时又核对了：sdk.d.ts:2018-2036、2505-2624、3520-3548、8440-8460、10785-10840、10970-10976、11134-11168；policy.rs:20-35、215-262；lib.rs:1020-1035、1165-1200、1240-1330；gateway.rs:468-560；main.ts:28-64、300-600；tests/probe-sdk-behavior.mjs:135-152、286-302；probe:100-142；pipeline.rs 里的 `lane_b`；scratchpad 里保存的 Claude Code changelog 副本（lifecycle/changelog.md.txt：2.1.160、2.1.269、2.1.284、2.1.353 几条）。

**冲突项，以复核结果为准**
- PreToolUse 闸门：早先的分项记为缺失，现在已经有了（main.ts:519-531、lib.rs:1278-1317）。“自己批准的调用”这一缺口已经关上，只剩身份转发。
- 经过自定义网关时强度是否发送：会发送（probe:122-126）。
- 普通任务是否在独立 worktree 里运行：不是，在项目根目录（lib.rs:356）。
- 流水线界面是否存在：存在（src/views/Pipeline.tsx、Run.tsx；src/api.ts:375-382）。

**网页来源**
- URL 都来自分项调研的记录（scratchpad 里的 orca-notes.md、surfaces-notes.md、provider-effort-items.json），这次没有重新打开，标为“据 sweep”。各条记录的抓取日期是 2026-12-22；Orca 的发布记录最晚到 1.4.318（2026-12-22）。
- 核查阶段重新打开过（2026-12-22）：code.claude.com 的 model-config、workflows、commands、vs-code-guide、desktop、checkpointing、fast-mode、settings-reference；api-docs.deepseek.com 的 anthropic_api、thinking_mode；developers.openai.com 的 reasoning.md；stablyai/orca 的 issue #40402（含时间线）和 PR #40403、#40405、#40906、#70411。经核查改正的条目标“核查时打开”。

**没读到或未验证**
- 各第三方服务对 adaptive thinking 和 effort 的实际接受情况（DeepSeek 已按文档改正：其他取值会被映射，不会被拒）；
- AskUserQuestion 的 answers 结构；
- 哪些内置技能带 shell 命令；`skills: []` 是否等于全部关闭；
- 快速模式：探测（与主机相同的 env）里请求已带 `speed:'fast'`；真实 Anthropic API 经网关是否接受这个组织的快速请求，第三方是否接受 `speed`，都未验证；
- 第三方模型能不能开 ultracode；
- `Monitor` 的入参字段；
- `thinking: disabled` 在哪些模型上有效；
- `dontAsk` 模式的行为；
- 模型中途自己进入计划模式后 Bash 是否失败（未核实）；`useAutoModeDuringPlan:false` 或 `askWhenAutoModeCannotCheck` 能否避免（未测）；
- 跨会话消息：类型说明默认已拒收（sdk.d.ts:11140），未实测；
- SDK 会话里自动记忆是否开启；
- `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` 对网关和鉴权配置的副作用；`managedSettings` 是否保留 `maxEffortLevel`；
- 本机有 IT 托管的 Claude Code 设置时，会不会加载进应用的会话：`settingSources` 的说明只提 user/project/local（sdk.d.ts:2586-2601），`managedSettings` 的说明暗示托管层仍然存在（sdk.d.ts:2514-2528）；
- 工作流 `parallel`/`pipeline` 每次 4096 项的上限（据 sweep，未逐字核对）。
- 另一个构建在 19:13-19:15 新加了 tests/probe-controls-a.mjs 和 tests/probe-controls-b.mjs，正在测上面好几项：AskUserQuestion 的答案、技能和 PreSkillShellCommand、`disallowedTools` 能否拿掉工具、打断、后台任务和 `stopTask`、加 SKIP 变量的快速模式、思考块、ultracode、上下文、自动记忆、`crossSessionInbound`、`CLAUDE_CODE_EXTRA_BODY`。结果还没写进 docs/policy-coverage-probe.md（最后修改 15:24），本审计也没有运行它们。

**失败**：无。

## 7. 核实记录

核查对象：P0/P1 行背后的 108 条说法。结果：99 条成立，8 条被推翻，1 条存疑，0 条没查。

| 编号 | 原说法 | 核查结论 | 改动 |
|---|---|---|---|
| effort-cap.c1 | `maxEffortLevel` 只在托管层起限制作用 | 推翻：任何设置来源都生效，多个来源取最低值，包括 `settings`（--settings 层）；只读托管层的是 `lockedEffortLevel`（sdk.d.ts:10793-10797） | 表格行和 3.1 改正；主机启动时设 `settings.maxEffortLevel` 作为客户端钳制，网关仍是权威钳制（它管不到 `CLAUDE_CODE_EXTRA_BODY`）；级别不变 |
| ultracode.c4 | ultracode 在模型菜单里，打开后强度为 xhigh；并发上限 16 等 | 推翻：“在模型菜单里”只对 VS Code 成立，CLI 在 `/effort` 里；2.1.284 起开关不改强度；16 是工作流运行时的默认并发，CPU 少时更低，可设 1–256，不是 ultracode 特有。“由 Claude 决定何时跑”“1000 次 agent()”“不再出现大型工作流提醒”成立 | 表格行、3.12、Q2 改正；设计从“打开时把强度提到 xhigh”改为“不改强度，模型不支持 xhigh 时不提供”；级别不变 |
| policy-tool-catalog.c4 | 模型自己进入计划模式后 Bash 会以 `auto_mode_unchecked` 失败，所以应禁止 EnterPlanMode | 存疑：只实测了“以 plan 模式启动”；探测里中途进入之后没有再调 Bash | 标“未核实”；补上替代修法（`askWhenAutoModeCannotCheck`、`useAutoModeDuringPlan`）；整行从 P0 降为 P1，Workflow 条目并入 ultracode（3.12） |
| gateway-effort-translation.c4 | DeepSeek 的 effort 只接受 low/high/max | 推翻：生效的只有这三档，但其他取值会被映射（minimal→low，medium/xhigh→high，ultra→max），不会被拒；“adaptive 按 enabled 处理”成立 | 3.5 改正；级别不变 |
| gateway-effort-translation.c5 | OpenAI 的 `reasoning_effort` 从 none 到 xhigh，随模型而变 | 推翻一半：随模型而变成立，但最高一档是 max；取值还随接口（Chat Completions 和 Responses）而变，部分模型在 Chat Completions 上以 400 拒绝 max | 3.5 和 `openai-responses` 行改正；映射表改为按“服务商 × 模型 × 接口”维护；级别不变 |
| server-spend-meter.c3 | `modelPricing` 只能通过托管设置交给 Claude Code | 推翻：宿主应用设 `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` 后，可以经 `managedSettings` 提供（sdk.d.ts:8447；settings-reference） | 表格行和 3.6 改正，副作用标“未验证”；它仍在主机侧，内核计量仍是 P0 |
| fast-mode.c3 | 主机设了 NONESSENTIAL_TRAFFIC，据文档快速模式会被判为不可用（应用环境下未验证） | 推翻：文档引用无误，但同样 env 下的探测里快速模式照常发出（tests/probe-sdk-behavior.mjs:142；probe:127） | 3.3、Q4 改为“已探测：没有被挡住”，先不加 SKIP 变量；剩下未知的是真实 API 是否接受；级别不变 |
| model-switch-midtask.c4 | Orca 聊天界面里空闲时换模型的修复还在进行 | 推翻：2026-11-11 已由 PR #40906 发布，所选模型保留并从下一条消息起生效；立即应用到运行中进程的两个 PR（#40403、#40405）没有合并 | 表格“谁有”改正；级别不变 |
| checkpoints-rewind.c4 | 检查点不覆盖 Bash 改的文件，也不覆盖外部修改 | 推翻：Claude 编辑过的文件，回退时连之后 Bash 的修改也一起撤销，还会丢掉外部修改；只有只被 Bash 改过、或编辑工具没碰过的文件不受影响。原说法还漏了子 agent、排队消息、链接路径几条限制 | Q6 改正并补上限制；不用 SDK 回退的理由更充分，仍是 P1 |

定稿时自查（不在 108 条之内）
- `cross-session-inbound`：sdk.d.ts:11140 说，设了 `CLAUDE_CONFIG_DIR`、又不加载用户设置的 SDK 会话，默认拒收来自其他配置目录的消息，应用正是这样配置的（main.ts:421、543）。原来的理由“本机其他会话可以注入提示词”按类型说明不成立（未实测），降为 P2；出站的 `SendMessage`/`ListAgents` 归 `policy-tool-catalog` 禁用。
- `best-of-n`：流水线已经有二选一（pipeline.rs:342、1109-1113、1261；src/views/Compare.tsx），而 pipeline.rs 在本文初稿之前就已改过（15:13）。“缺”改为“部分”，级别不变。
- 另一个构建新加的 tests/probe-controls-a.mjs、probe-controls-b.mjs 覆盖了好几个未验证项，已在第 6 节列出。

## 8. 验收补充（2026-12-22 晚，审计定稿之后）

审计是只读的，没有运行应用。定稿之后，在验收第 4 步时又用实验查出下面几条，它们修正了第 2 节里两行“已有”的说法：

- **`pretooluse-gate`（表中记为“有”）**：闸门确实有了，但主机在内核判“允许”时让钩子强制放行，等于跳过了 Claude Code 自己的检查。再加上内核只按字面路径判断，项目里只要有一个指向外面的目录链接，读取和搜索就能到项目外。实验里读到了项目外文件的内容。
- **`protected-paths`（表中记为“有”）**：同一个原因，经链接的写入在内核这一步也会被放行。
- **免审批命令**（表里没有这一行）：`git diff --stat` 这类默认免审批的命令后面可以追加任意参数，于是能读任意文件；只读角色和无人值守的流水线步骤同样能用。
- **`Glob` 的绝对路径**：能列出项目外的文件名。

证据和修复方向见 `docs/policy-coverage-probe.md` 第三部分，复现脚本是 `tests/probe-gate-escapes.mjs`。这几条排在所有 P0 之前修。
