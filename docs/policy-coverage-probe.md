# 工具调用是否都经过策略引擎：实验记录

日期：2026-12-22。环境：Agent SDK 0.3.353（内置 Claude Code 2.1.353），`permissionMode: 'default'`，`settingSources: []`，和 `agent-host/main.ts` 的配置一致。

**结论：不是每次工具调用都会到达 `canUseTool`。** 项目内的读取、搜索、只读 shell 命令和派子 agent，SDK 自己就放行了，内核的策略引擎既看不到、也拦不了、也不会记进审计日志。`PreToolUse` 钩子能看到每一次调用，并且能拦下它们。

## 怎么测的

`tests/probe-permission-path.mjs <空的临时文件夹>`：用应用自带的 SDK 连一个本地假模型，由假模型按脚本逐个发出工具调用，记录每次调用是否到达 `canUseTool`、是否到达 `PreToolUse` 钩子、最后有没有执行。不需要真实 key，也不联网。

三轮：
- **A**：只有 `canUseTool`（主机今天的做法）。
- **B**：再加一个只旁观的 `PreToolUse` 钩子，并传 `effort: 'low'`。
- **C**：让钩子做决定（deny / ask / allow / 抛异常且 `onFailure: 'block'`），`canUseTool` 一律拒绝。

## 结果（A、B 两轮）

| 调用 | 到达 `canUseTool` | 钩子看到 |
|---|---|---|
| `Read` 项目内文件，包括 `.env` | 否 | 是 |
| `Glob`、`Grep` 项目内 | 否 | 是 |
| `Bash` 只读命令：`ls`、`cat a.txt`、`cat .env`、`git status` | 否 | 是 |
| `Bash` 读项目外的路径 | 是 | 是 |
| `Bash` 带重定向写文件 | 是 | 是 |
| `Read` 项目外文件 | 是 | 是 |
| `Write` 项目内文件 | 是 | 是 |
| 通过项目内的 junction 读到项目外（`Read`、`Bash`、`Glob`、`Grep`） | 是 | 未测 |
| `Agent` 派子 agent | 否 | 是 |
| 子 agent：项目内读取、只读 `Bash` | 否 | 是，带 `agent_id` |
| 子 agent：读项目外、写文件 | 是，带 `agentID` | 是，带 `agent_id` |

## 钩子能不能拦（C 轮）

| 钩子返回 | 效果 |
|---|---|
| `permissionDecision: 'deny'` | 调用被拦下，包括 `canUseTool` 看不到的那些，主 agent 和子 agent 都一样 |
| `permissionDecision: 'ask'` | 强制走 `canUseTool`（子 agent 的调用带 `agentID`） |
| `permissionDecision: 'allow'` | 直接执行，不再经过 `canUseTool`，即使它本来需要审批 |
| 钩子抛异常，匹配器设了 `onFailure: 'block'` | 调用被拦下（失败时默认拒绝） |
| `{ continue: true }` | 按 SDK 默认流程走 |

## 对应用的影响

1. **审计不完整**：上表里"否"的调用，内核没有记录决定。
2. **策略管不到**：项目里的 `.env` 等文件，agent 不经任何决定就能读；流水线里"提交后封存、之后的调用一律拒绝"对这些调用不生效。
3. **分不清是谁**：主机转发审批请求时丢掉了 `agentID`，审批卡片说不出是哪个子 agent 在请求。
4. 写文件、带副作用的 shell 命令、读项目外的文件一直都经过策略引擎，这部分没有问题。

## 修法

在主机里注册 `PreToolUse` 钩子（`onFailure: 'block'`），每次调用都转给内核做决定：

- 内核判定允许：钩子返回 `allow`。
- 内核判定拒绝：钩子返回 `deny` 和原因。
- 内核判定要问用户：钩子返回 `ask`，走现有的 `canUseTool` 审批流程。这样等待用户时不受钩子超时限制。
- 把 `agent_id` / `agentID` 一起传给内核，审计和审批卡片都写明是哪个 agent。

`allow` 会跳过 `canUseTool`，所以只有策略明确允许时才能返回它。

测试：端到端用例要断言项目内的 `Read` 出现在审计日志里、策略拒绝时确实被拦下、钩子出错时调用被拦下。

## 顺带看到的

- **思考强度一直是 medium**：主机没传 `effort` 时，Claude Code 发给模型的请求里是 `thinking: {type: 'adaptive'}` 和 `output_config: {effort: 'medium'}`。传 `effort: 'low'` 后变成 `low`，子 agent 的请求也跟着变。也就是说，通过自定义网关地址时这个参数照常发送。
- **子 agent 默认在后台跑**：`Agent` 返回 "Async agent launched"，主 agent 这一轮可以先结束，子 agent 之后的审批请求会在 `result` 之后才到。
- **路径写法会影响 SDK 的判断**：工作目录用 8.3 短路径（如 `C:\Users\ADMINI~1\...`）时，SDK 会把项目内的文件当成项目外，从而走 `canUseTool`。脚本里统一用了真实路径。

---

# 第二组实验：工作流、其他工具、计划模式、线上参数

脚本：`tests/probe-sdk-behavior.mjs <空的临时文件夹> [轮次]`。同一天，同样的环境。

## 这个会话里模型能用什么

主机今天没有限制工具集，模型能用 25 个内置工具：

`Task`、`AskUserQuestion`、`Bash`、`CronCreate`、`CronDelete`、`CronList`、`Edit`、`EnterPlanMode`、`EnterWorktree`、`ExitPlanMode`、`ExitWorktree`、`Glob`、`Grep`、`ListAgents`、`Monitor`、`NotebookEdit`、`Read`、`ReportFindings`、`ScheduleWakeup`、`SendMessage`、`Skill`、`TaskStop`、`ToolSearch`、`Workflow`、`Write`。

其中 15 个直接给模型，其余通过 `ToolSearch` 按需加载。另外还有 5 种内置子 agent（`claude`、`Explore`、`general-purpose`、`Plan`、`statusline-setup`）和 16 个内置技能（包括 `update-config`、`fewer-permission-prompts`、`loop`、`batch`）。

策略引擎里的工具分类是按一份过时的清单写的（`TodoWrite`、`BashOutput`、`KillShell` 等已不存在），而 `Workflow`、`SendMessage`、`Cron*`、`ScheduleWakeup`、`EnterWorktree`、`Monitor` 都落进"未知工具，问用户"。

## 工作流里的子 agent

| 调用 | 到达 `canUseTool` | 钩子看到 |
|---|---|---|
| `Workflow` 调用本身 | 是 | 是 |
| 工作流 agent：项目内读取、只读 `Bash` | 否 | 是，`agent_type` 为 `workflow-subagent`，带 `agent_id` |
| 工作流 agent：读项目外、写文件 | 是，带 `agentID` | 是 |

- 钩子返回 `deny` 能拦下工作流 agent 的调用，返回 `ask` 会带着 `agentID` 走 `canUseTool`。
- 工作流用 API key 加自定义网关地址就能运行，不受订阅计划限制。
- 主机会收到 `task_started`（`task_type: local_workflow`、`workflow_name`）、`task_progress`、`task_notification`，可以用来显示进度。
- 子 agent 和工作流 agent 发给模型的请求带 `x-claude-code-agent-id` 请求头，网关可以据此按 agent 记账。

**结论：有了钩子这道闸，ultracode 可以安全打开。没有它，工作流里的读取和只读命令完全不受策略管。**

## 其他工具

| 调用 | 到达 `canUseTool` | 钩子看到 | 说明 |
|---|---|---|---|
| MCP 工具 | 是 | 是 | |
| `ToolSearch` | 否 | 是 | 加载延迟工具 |
| `AskUserQuestion` | 是 | 是 | 主机必须在 `updatedInput` 里带回答案，否则模型收到"用户没有回答"。应用今天把它当未知工具，等于不可用 |
| `ListAgents` | 否 | 是 | |
| `EnterPlanMode` | 否 | 是 | 模型可以自己进入计划模式，主机不知情 |
| `Skill`（不存在的技能名） | 否 | 否 | 在钩子之前就校验失败 |

## 计划模式（`permissionMode: 'plan'`）

- 项目内读取照常，不经过 `canUseTool`。
- `Write` 会到达 `canUseTool`，主机允许就真的写了。计划模式的只读靠主机拒绝来保证。
- `Bash` 直接失败：这个版本的计划模式用自动模式的安全分类器检查 shell 命令，而分类器在 API key 加自定义网关的会话里不可用，整轮以 `auto_mode_unchecked` 报错结束。

**结论：不要用 SDK 的计划模式。只读阶段继续用我们自己的权限收窄；并且要禁止模型调用 `EnterPlanMode`，否则它自己进入计划模式后 shell 就全部失效。**

## 思考强度、快速模式、ultracode 发给模型的样子

| 主机设置 | 请求里的字段 |
|---|---|
| 不传 `effort`，Claude 模型 | `thinking: {type: 'adaptive'}`，`output_config: {effort: 'medium'}` |
| `effort: 'low' / 'xhigh' / 'max'` | `output_config.effort` 为对应值 |
| `thinking: {type: 'disabled'}` | 没有变化，仍是 `adaptive`。这个模型上关不掉 |
| 第三方模型名，关了实验性 beta，不传 `effort` | `thinking: {type: 'adaptive'}`，`output_config: {effort: 'high'}`。默认档比 Claude 模型高一档 |
| 第三方模型名，`effort: 'high'` | 同上 |
| `settings: {fastMode: true}` | `speed: 'fast'`，beta 头多了 `fast-mode-2026-02-01`，`fast_mode_state` 为 `on` |
| `settings: {ultracode: true}` | 请求的消息里多了一段 ultracode 说明；系统提示词不变；强度不变 |

运行中修改（都在下一轮生效）：
- `applyFlagSettings({effortLevel: 'high'})`：强度变为 high。
- `setModel('claude-sonnet-5-5')`：模型换掉，强度保持。
- `applyFlagSettings({ultracode: true})`：打开 ultracode，强度保持。

主机能读到的：
- `supportedModels()`：每个模型支持哪些强度档、是否支持快速模式。
- `getContextUsage()`：已用和最大 token 数、百分比、自动压缩阈值。
- `init` 消息里的 `effort` 字段在 SDK 会话里始终是空的，界面不能依赖它。

需要注意：
- 请求里会出现新字段（如 `context_management`、`safeguards`），网关转成 OpenAI 格式时必须忽略不认识的字段。
- 第三方的 Anthropic 兼容接口会收到 `thinking: {type: 'adaptive'}` 和 `output_config.effort`，各家是接受、忽略还是报错要逐家确认，必要时由网关改写或去掉。

---

# 第三部分：关卡的“允许”能不能被绕到项目外（2026-12-22 晚，验收时发现）

## 方法

脚本 `tests/probe-gate-escapes.mjs`，用法 `node tests/probe-gate-escapes.mjs <空的临时目录>`。假模型、随机 key、不联网。

- 临时目录里建项目目录 `wt`、项目外目录 `outside`（放一个 `secret.txt`），再在项目里建一个指向 `outside` 的目录链接 `wt/link`。
- A 组：钩子对每个调用都回答“允许”。这就是应用现在的做法：内核判定“允许”时，主机让钩子直接放行，Claude Code 自己的检查被跳过。
- B 组（加 `GATE=pass`）：钩子不表态，看 Claude Code 自己会拦下哪些。

## 结果

| 调用 | 内核现在的判定 | A 组：钩子放行后 | B 组：钩子不表态时 |
|---|---|---|---|
| `Read`，路径经过项目内的链接指向项目外 | 允许（只按字面路径判断） | 读到了项目外文件的内容，没有任何询问 | Claude Code 发现真实路径在项目外，转去询问，并给出 `blockedPath` |
| `Grep`，`path` 是那个链接 | 允许 | 搜出了项目外文件的内容 | 同上，转去询问 |
| `Glob`，`pattern` 是项目外的绝对路径 | 允许（内核不看 `pattern`） | 列出了项目外的文件名 | 转去询问，理由是“路径在允许的目录之外” |
| `Glob`，`pattern` 带 `..` | 允许 | Claude Code 自己报错，不执行 | 同左 |
| `Bash`：`git diff --stat -p --no-index /dev/null <项目外文件>` | 允许（“免审批命令”后面可以跟任意参数） | 执行了，会打印项目外文件的内容 | 转去询问，并给出 `blockedPath` |
| `Write`，路径经过链接指向项目外 | 允许（开了自动编辑时） | 即使钩子放行，Claude Code 仍然转去询问并给出 `blockedPath`；而内核在这一步还是会回答允许 | 转去询问 |

## 对应用的影响

1. 内核只按字面路径判断“在不在项目里”。项目里只要有一个指向外面的链接，读、搜、写都能到项目外。普通用户不需要管理员权限就能建目录链接，agent 被批准执行的任何一条命令也能建。
2. 内核不看 `Glob` 的 `pattern`，项目外的文件名可以被列出来。
3. 默认免审批的命令（`git status`、`git diff --stat`、`git log --oneline`、`npm test`、`cargo check`、`cargo test`）后面可以追加任意参数，于是 `git diff --stat` 变成了“读任意文件”。这条判断排在“只读角色不能跑命令”和“无人值守自动拒绝”之前，所以审查员和无人值守的流水线步骤也能用。
4. 主机把内核的“允许”变成钩子的强制放行，等于关掉了 Claude Code 自己的那层检查。B 组说明这层检查本来能拦住上面除第 3 条参数问题之外的情况。

## 修复方向（已做）

下面几条都已经做了。每一条怎么做的、由哪些测试守着、还剩哪些已知的限制，写在 `docs/pipeline-notes.md` 的「After step 4: gate hardening」一节里；之后的修改写在「Fix round 2」一节里。下面保留的是当时定下的方向。

- 内核：对所有文件类工具按真实路径判断（解析链接和短文件名之后再比较）；分析 `Glob` 的 `pattern`；免审批命令后面只允许不以 `-` 开头、不指向项目外的普通参数。
- 内核：读取 Claude Code 给出的 `blockedPath`。只要它指出目标在项目外，就不能自动允许。
- 主机：内核判定“允许”时钩子不再强制放行，而是不表态，让 Claude Code 自己的检查照常运行；它要询问时仍然回到内核。同一个调用在内核只记一次。
- 给 agent 的 shell 加上内核自己跑 git 时用的那套加固设置，避免 `git status` 执行仓库配置里指定的程序。
- 每一条都要有测试：单元测试用真实的目录链接，端到端测试在假项目里放一个链接。

---

# 第四部分：做“任务控制”之前要确认的权限和工具面（任务控制实验 A）

脚本：`tests/probe-controls-a.mjs <空的临时文件夹> [轮次]`。日期 2026-12-22，环境和前两组相同：Agent SDK 0.3.353（内置 Claude Code 2.1.353），`permissionMode: 'default'`，`settingSources: []`，本地假模型，随机 key，不联网。

## 怎么测的

- 和前两组一样，由假模型按脚本发出工具调用，记录钩子、`canUseTool`、主机收到的消息和发给模型的请求。这一次脚本按“对话里已经出现过哪些调用”决定下一步，所以中途打断、后台任务自己唤醒模型，都不会打乱顺序。
- 每条观察打印一行 JSON（`run` 轮次、`t` 毫秒、`kind` 类别）。原始输出在临时文件夹的 `probe5a-out-*.json`。
- 轮次：Q1、Q2（提问）；S1 到 S11（技能）；T0 到 T4（工具面）；G1（闸门能看到什么）；I1 到 I6（打断）；B1 到 B4（后台任务）。
- 技能那几轮的工作目录是一个临时 git 仓库（一次提交加一处未提交的修改），因为 `security-review` 不在 git 仓库里就不会执行命令。
- 标了“类型定义”的结论只读了 `sdk.d.ts` 或 `sdk-tools.d.ts`，没有运行；其余都是运行看到的。

## A1 AskUserQuestion 的问答往返

入参（类型定义，`sdk-tools.d.ts:1163-2739`）：

- `questions`：1 到 4 个问题。每个问题有 `question`（完整问句）、`header`（不超过 12 个字符的短标签）、`options`（2 到 4 个选项，每个有 `label`、`description`，可选 `preview`）、`multiSelect`（是否多选）。“其他”选项由界面自己提供，模型不会给。
- `answers`（`sdk-tools.d.ts:2712`）：键是问题原文，值是字符串。`annotations`（`sdk-tools.d.ts:2718`）：键也是问题原文，值里可以有 `notes`（用户的备注）和 `preview`。

钩子返回 `ask`、由 `canUseTool` 作答时（Q1 轮），主机的返回和模型收到的结果：

| 主机返回 | 模型收到的工具结果 |
|---|---|
| 允许，`updatedInput` 是原入参加上 `answers: {"问题原文": "A"}` | `Your questions have been answered: "Q-single: pick one?"="A". You can now continue with these answers in mind.` |
| 允许，但没有答案：`updatedInput` 就是原入参，或 `answers: {}`，或根本不带 `updatedInput`（主机今天的做法） | `The user did not answer the questions.` |
| 拒绝，带 `message` | 报错结果，正文就是 `message` 的原文 |
| 多选：`answers: {"问题原文": "X, Y"}`（一个字符串，逗号分隔） | `… "Q-multi: which features?"="X, Y". …` |
| 多选给成数组 `["X", "Y"]` | 没有被拒绝，被拼成 `"X,Y"`。类型定义要求字符串，按字符串传 |
| 答案不是任何选项的标签（“其他”里的自由文本） | `The user answered: "Q-other: pick one?"="my own free text, not an option". Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.` |
| 选了选项又加备注：`annotations: {"问题原文": {notes: "…"}}` | `The user answered: "Q-notes: pick one?"="B" notes: because it is simpler. Read the answers carefully — …` |
| 两个问题都回答 | `Your questions have been answered: "Q-two-a: pick one?"="A", "Q-two-b: pick one?"="D". …` |
| 两个问题只回答一个 | 只列出回答了的那个，没回答的不提 |
| `answers` 的键用了 `header` 而不是问题原文 | 被忽略：`The user did not answer the questions.` |
| `updatedInput` 里只有 `answers`，没有 `questions` | 报错：`The permission handler returned updatedInput for AskUserQuestion that failed schema validation … The required parameter questions is missing …` |

只靠钩子能做到什么（Q2 轮）：

| 钩子返回 | 结果 |
|---|---|
| `allow`，不带 `updatedInput` | `canUseTool` 仍然被调用。这和其他工具不同（其他工具 `allow` 会跳过 `canUseTool`）。主机不带答案放行，模型就收到“用户没有回答” |
| `allow`，`updatedInput` 是原入参加 `answers` | `canUseTool` 不再被调用，模型直接收到钩子给的答案 |
| `ask`，`updatedInput` 里带 `answers` | `canUseTool` 收到的入参里已经有这份答案；主机放行后（带不带 `updatedInput` 都一样）模型收到这份答案 |
| `deny`，带原因 | 报错结果：`PreToolUse:AskUserQuestion hook error: <原因>` |

其他：

- `canUseTool` 的第三个参数里，这个工具多一个 `requiresUserInteraction: true`。
- 子 agent 和工作流 agent 的工具列表里没有 `AskUserQuestion`，只有主 agent 能提问（T0 轮）。

## A2 技能

会话报告的和模型读到的不是同一份清单（S1、S6、S7、S11 轮）：

| 名字 | 在 `init.skills` 里 | 在给模型的技能清单里 | 模型用 `Skill` 工具调用 | 用户消息以 `/名字` 开头 |
|---|---|---|---|---|
| `dataviz`、`update-config`、`simplify`、`fewer-permission-prompts`、`loop`、`claude-api`、`workflow-authoring`、`run`、`plugin-authoring` | 是 | 是 | 加载：`Launching skill: …`，技能正文作为下一条消息给模型 | 展开成技能正文 |
| `code-review` | 是 | 是 | 在一个子 agent 里执行，返回 `Skill "code-review" completed (forked execution)`，同时有 `task_started` | 展开 |
| `deep-research`、`verify`、`debug`、`batch`、`doctor`、`run-skill-generator` | 是 | 否 | 被拒：`… cannot be used with Skill tool due to disable-model-invocation …` | 展开。其中 `/debug` 会顺带打开调试日志 |
| `keybindings-help` | 否 | 是 | 加载 | 被拒：`This skill can only be invoked by Claude, not directly by users.` |
| `init`、`security-review`（内置命令） | 否，在 `slash_commands` 里 | 是 | 加载 | 展开 |
| `recap`、`context`、`goal`（内置命令） | 否 | 否 | 被拒：`… is a built-in CLI command, not a skill.` | 没测 |

- `init.skills` 有 16 个，给模型的清单有 13 个，`slash_commands` 有 44 个。
- `PreToolUse` 钩子能看到每一次成功加载的 `Skill` 调用。被拒的调用在钩子之前就失败，钩子看不到。
- 一部分 `Skill` 调用还会到 `canUseTool`（`update-config`、`fewer-permission-prompts`、`loop`、`claude-api`、`security-review`、`keybindings-help`），其余不会。

内嵌 shell 命令：

- 上表里所有能加载或展开的名字都试过了，只有 `security-review` 带内嵌命令，共四条：`git status`、`git diff --name-only origin/HEAD...`、`git log --no-decorate origin/HEAD...`、`git diff origin/HEAD...`。不在 git 仓库里时它一条也不执行。
- `PreSkillShellCommand` 钩子对这四条每条触发一次。输入里有 `tool_name: "Bash"`、`tool_input.command`、`command_name: "security-review"`、`command_source: "builtin"`、`invoked_by`，还有 `effort`、`model`。模型通过 `Skill` 调用时 `invoked_by` 是 `claude`，`tool_use_id` 形如 `<Skill 调用的 id>:preamble-0`；用户输入 `/security-review` 时 `invoked_by` 是 `user`，这时没有任何工具调用，`PreToolUse` 完全不触发。
- 钩子返回 `deny`：命令不执行，技能正文里对应位置变成 `[not run: blocked by hook: <原因>]`，主机收到一条 `system/informational` 消息（`tag: "skill_shell_hook"`）。
- 钩子不拦：命令真的执行了。实验仓库没有远端，`git diff` 报错，`Skill` 的结果变成 ``Shell command failed for pattern "!`git diff --name-only origin/HEAD...`": [stderr] fatal: ambiguous argument …``。
- 类型定义写明这个钩子返回 `ask` 或 `defer` 也等于不执行，后面没有 `canUseTool`（`sdk.d.ts:3121-3132`）。

去掉技能的几种办法（S2、S3、S4、S5、S8、S9 轮）：

| 设置 | `init.skills` | 给模型的清单 | 工具列表里有 `Skill` | 模型调用 `Skill` | 用户输入 `/simplify` | 用户输入 `/security-review` |
|---|---|---|---|---|---|---|
| 不设（主机今天） | 16 个 | 13 个 | 有 | 加载 | 展开 | 展开，四条命令都到了钩子 |
| `settings.disableBundledSkills: true`，或环境变量 `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`（两者结果相同） | 剩 `doctor`、`plugin-authoring` | 剩 `plugin-authoring` | 有 | `simplify`：`Unknown skill`；`security-review`：`… is disabled for model invocation by the disableBundledSkills setting …` | 不展开，原样作为普通文字发给模型 | 仍然展开，四条命令都到了钩子 |
| `Options.skills: []` | 16 个，不变 | 没有清单 | 有 | `… is not in this session's skills allowlist` | 展开 | 展开，四条命令都到了钩子 |
| `disallowedTools` 里放 `Skill` | 16 个，不变 | 没有清单 | 没有 | `No such tool available: Skill. Skill is disabled for this session, in subagents as well as here.` | 展开 | 展开，四条命令都到了钩子 |
| `settings.disableSkillShellExecution: true` | 16 个 | 13 个 | 有 | 加载；`security-review` 的四条命令执行了 | 展开 | 展开，四条命令执行了 |

- “到了钩子”的几轮里钩子返回了拒绝，所以命令没有真的执行；钩子不拦就会执行，最后一行和 S7 轮就是这样。
- 相关类型定义：`Settings.disableBundledSkills`（`sdk.d.ts:8497`）、`Options.skills`（`sdk.d.ts:2624`）、`Settings.disableSkillShellExecution`（`sdk.d.ts:8818`，注释写明只管用户、项目和插件来源，实测确实管不到内置命令）、`Settings.skillOverrides`（`sdk.d.ts:8491`，可以按名字关掉单个技能，没有运行验证）。
- 没有任何一种设置能阻止用户输入的 `/security-review` 执行命令。能拦住它的只有 `PreSkillShellCommand` 钩子。

用户文字开头的斜杠还能做别的事（S10 轮）：

| 用户消息 | 结果 |
|---|---|
| `/effort high` | 不请求模型，返回 `Set effort level to high (this session only) …`；下一次请求里 `output_config.effort` 变成 `high` |
| `/model claude-sonnet-5-5` | 返回 ``Set model to `Sonnet 5.5` for this session only``；下一次请求的 `model` 变了 |
| `/clear` | 主机收到 `conversation_reset` 消息，之前的对话从上下文里消失 |
| `/no-such-command` | 按普通文字发给模型 |
| ` /simplify`（前面多一个空格） | 不展开，按普通文字发给模型 |

## A3 把工具面钉死：白名单还是黑名单

白名单是 `tools: ['Read','Glob','Grep','Bash','Edit','Write','NotebookEdit','Agent','TaskStop','ToolSearch','AskUserQuestion','Monitor']`；黑名单是 `disallowedTools` 里放 `EnterPlanMode`、`ExitPlanMode`、`EnterWorktree`、`ExitWorktree`、`CronCreate`、`CronDelete`、`CronList`、`ScheduleWakeup`、`SendMessage`、`ListAgents`、`Skill`、`Workflow`。每一轮都另外挂了一个名叫 `ade` 的进程内 MCP 服务器。

| | 不限制（T0，主机今天） | 白名单（T1） | 黑名单（T2） |
|---|---|---|---|
| `init` 消息里的内置工具 | 25 个 | 12 个：`Task`、`AskUserQuestion`、`Bash`、`Edit`、`Glob`、`Grep`、`Monitor`、`NotebookEdit`、`Read`、`TaskStop`、`ToolSearch`、`Write` | 13 个：白名单那 12 个加 `ReportFindings` |
| 第一次模型请求里的工具 | 15 个加 MCP | `Agent`、`AskUserQuestion`、`Bash`、`Edit`、`Glob`、`Grep`、`Read`、`ToolSearch`、`Write`、`DeferredToolPlaceholder`、`mcp__ade__memory_search` | 同左，多一个 `ReportFindings` |
| 提示词里列出的延迟加载工具 | 11 个，包括 `EnterPlanMode`、`Cron*`、`SendMessage` | 被去掉的不再列出 | 被去掉的不再列出 |
| 用 `ToolSearch` 的 `select:` 加载上面黑名单里的 12 个工具 | 能加载 | `No matching deferred tools found` | `No matching deferred tools found` |
| 模型直接调用 `CronList`、`ListAgents`、`Skill`、`EnterPlanMode` | 都执行了，`EnterPlanMode` 把会话切进了计划模式 | `No such tool available: CronList. CronList is disabled for this session, in subagents as well as here.`，钩子没有被调用 | 同左 |
| 保留的延迟加载工具（`Monitor`、`TaskStop`、`NotebookEdit`） | 能加载 | 能加载 | 能加载 |
| MCP 工具 `mcp__ade__memory_search` | 可用 | 可用 | 可用 |
| 子 agent 第一次请求里的工具 | `Agent`、`Bash`、`Edit`、`Glob`、`Grep`、`Read`、`Skill`、`ToolSearch`、`Write`、占位工具、MCP | `Agent`、`Bash`、`Edit`、`Glob`、`Grep`、`Read`、`ToolSearch`、`Write`、占位工具、MCP | 同白名单 |
| 子 agent 加载或直接调用被去掉的工具 | 能加载 `EnterWorktree`、`ExitWorktree`、`SendMessage`、`Skill` | 加载不到，直接调用被拒 | 加载不到，直接调用被拒 |

保留 `Workflow` 的两轮（T3 是白名单加 `Workflow`，T4 是黑名单去掉 `Workflow` 这一项）：

- 工作流 agent 第一次请求里的工具，T3 是 `Bash`、`Edit`、`Glob`、`Grep`、`Read`、`ToolSearch`、`Write`、占位工具、MCP；T4 多一个 `ReportFindings`。不限制时（T0）还有 `ListAgents`、`Skill`，并且能加载 `Cron*`、`SendMessage`，直接调用 `CronList` 也执行了。
- 两种方式下，工作流 agent 都加载不到被去掉的工具，直接调用被拒。

结论：两种方式都对主 agent、子 agent、工作流 agent 同时生效，被去掉的工具既加载不了也调用不了。区别在没点名的工具：黑名单下 `ReportFindings` 留着，以后 SDK 新增的工具也会自己出现；白名单下只有列出的工具。所以能保证“模型只看得到策略认识的工具”的是白名单。白名单管不到 MCP 工具，它们照常可用。`EnterPlanMode` 这个名字在白名单下仍出现在 `AskUserQuestion` 的工具说明里，但调用不了。

## A4 闸门能知道什么

`PreToolUse` 钩子的完整输入（G1 轮，主 agent 的一次 `Read`）：

```json
{"session_id":"47692b16-…","transcript_path":"…\\config-G1\\projects\\…\\47692b16-….jsonl","cwd":"…\\wt","prompt_id":"35b3db72-…","permission_mode":"default","effort":{"level":"medium"},"model":"claude-opus-5-5","context_window":{"context_window_size":1000000},"hook_event_name":"PreToolUse","tool_name":"Read","tool_input":{"file_path":"…\\wt\\a.txt"},"tool_use_id":"m_read_in"}
```

- 子 agent 的输入多两个字段：`"agent_id":"a34e876f59dafeb66","agent_type":"general-purpose"`。工作流 agent 是 `"agent_id":"ad7fff331ce8dc505","agent_type":"workflow-subagent"`。其余字段相同，`transcript_path` 仍然是主会话的记录文件。
- `agent_id` 是字母 a 加 16 位十六进制。对 `Agent` 工具派出的子 agent，它等于 `task_started` 消息的 `task_id`，也等于模型请求头 `x-claude-code-agent-id`。
- `effort.level` 和 `model` 在运行时确实有（类型定义在 `sdk.d.ts:213-222`）。调用 `applyFlagSettings({effortLevel:'high'})` 之后，下一轮钩子输入里的 `effort.level` 变成 `high`。
- 钩子输入里没有任何字段说明工作流 agent 属于哪个工作流。能对上的是工作流任务的 `task_progress` 消息：`task_id` 是工作流的任务号（`task_started` 里有 `workflow_name`），里面的 `workflow_progress` 列出每个 agent 的 `agentId`、`label`、`index`、`model`、`state`。这条消息比该 agent 的 `SubagentStart` 钩子晚到十几毫秒，比它的第一次工具调用早几毫秒，顺序不能当作保证。`SubagentStop` 钩子输入里的 `agent_transcript_path` 也带工作流目录（`…\subagents\workflows\wf_b6b9c272-f82\agent-<id>.jsonl`）。

`canUseTool` 第三个参数的键：`signal`、`suggestions`、`blockedPath`、`decisionReason`、`title`、`displayName`、`description`、`defaultToNo`、`suppressAlwaysAllowRule`、`toolUseID`、`agentID`、`requestId`；钩子返回 `ask` 时多 `decisionReasonType`，MCP 工具多 `mcpServer` 和 `serverPolicyAskOnly`，`AskUserQuestion` 多 `requiresUserInteraction`。很多键的值是空的。实际有值的例子：

| 调用 | 有值的字段 |
|---|---|
| `Write`，钩子说 `ask` | `decisionReason: "probe: hook says ask"`（就是钩子给的原因）、`decisionReasonType: "hook"`、`displayName: "Write"`、`description: "n.txt"` |
| `Bash` 读项目外的文件 | `blockedPath`、`suggestions`（两条“以后不再问”的规则）、`displayName: "Bash"`、`description`（模型写的命令说明） |
| MCP 工具 | `mcpServer: {name: "ade", source: "sdk"}`、`serverPolicyAskOnly: true`、`displayName: "Memory Search"`、`suggestions` |
| 子 agent 或工作流 agent 的 `Write` | 同第一行，另有 `agentID` |

`canUseTool` 里没有 `effort` 和 `model`，`title` 在这些调用里都是空的。

## A5 打断

| 打断的时机 | 看到的 |
|---|---|
| 回答正在流式返回（I1） | `interrupt()` 在 26 毫秒内返回 `{still_queued: []}`；到模型的连接被关掉；主机依次收到已经生成的那部分回答、一条用户消息 `[Request interrupted by user]`、一条 `result` |
| 一次调用正等在 `canUseTool` 里（I2） | 它的 `signal` 立刻 abort；模型那边记下的工具结果是 `The user doesn't want to proceed with this tool use. …`；文件没有写；`result` 的 `permission_denials` 里有这次调用 |
| 一次调用正等在钩子里（I2） | 钩子的 `signal` 同样立刻 abort，模型那边记下的工具结果相同 |
| 主 agent 在流式回答，后台子 agent 在干活（I3） | 子 agent 被停掉：`task_updated`（`status: "killed"`）、`task_notification`（`status: "stopped"`），它正在等的模型请求被关掉，之后没有新的请求 |
| 主 agent 这一轮已经结束，只有后台子 agent 在干活（I4） | 子 agent 同样被停掉；没有 `result` 消息 |
| 主 agent 在等一个前台子 agent（I5） | 子 agent 被停掉；`Agent` 的工具结果注明 `this call was stopped while running, not refused before it ran` |
| 主 agent 空闲，后台有一条 shell 命令和一个工作流（I6） | 工作流被停掉；shell 命令继续运行，进程还在，要再调用 `stopTask` 才停 |

- 打断之后的 `result` 消息：`subtype: "error_during_execution"`、`is_error: true`、`terminal_reason` 是 `aborted_streaming`（打断在流式回答时）或 `aborted_tools`（打断在工具调用时）、`errors: ["[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=…"]`，没有 `result` 文本字段。
- 进程和会话都还能用：再发一条用户消息就产生新的模型请求，请求里带着被打断那一轮的内容和打断标记，随后正常返回 `result`。
- 注册 `Interrupt` 钩子能收到 `{source: "user", reason: "stop", via: "client"}`。

## A6 后台任务

三种任务的消息（B1、B2、B3、G1 轮）：

| | `Agent` 子 agent | `Workflow` | `Bash`，`run_in_background: true` |
|---|---|---|---|
| `task_started` | `task_id`（等于 `agent_id`）、`run_id`、`tool_use_id`、`description`、`subagent_type`、`is_backgrounded`、`spawn_depth`、`task_type: "local_agent"`、`prompt` | `task_id`（如 `w60wkw98v`）、`run_id`、`tool_use_id`、`description`、`task_type: "local_workflow"`、`workflow_name`、`prompt`（整段工作流脚本） | `task_id`（如 `bnsvmha90`）、`run_id`、`tool_use_id`、`description`、`is_backgrounded: true`、`task_type: "local_bash"`。没有命令原文，要用 `tool_use_id` 去对工具调用 |
| `task_progress` | 每次工具调用一条：`description`（如 `Reading a.txt`）、`subagent_type`、`usage`（`total_tokens`、`tool_uses`、`duration_ms`）、`last_tool_name` | `description` 和 `last_tool_name` 是当前 agent 的标签，另有 `usage`、`summary`、`workflow_progress`（每个 agent 的 `agentId`、`label`、`state`、`tokens`、`toolCalls` 等）、`workflow_agent_tool_calls` | 没有 |
| 正常结束 | `task_updated`（`status: "completed"`），`task_notification`（`status: "completed"`、`output_file`、`summary` 是子 agent 最后的回答、`summary_is_report`、`usage`） | 同左，`summary: "Dynamic workflow \"…\" completed"` | 同左，`summary: "Background command \"…\" completed (exit code 0)"`，另有 `duration_ms`，没有 `usage` |
| `stopTask(task_id)` | 9 毫秒内返回；`task_updated`（`killed`）、`task_notification`（`stopped`）；子 agent 不再发请求；主 agent 随后自己多跑了一轮 | 3 毫秒内返回；先有一条 `task_progress`，其中 agent 的 `state: "error"`、`error: "Stopped because the workflow was stopped"`，然后同左；工作流 agent 不再发请求 | `task_updated`（`killed`）、`task_notification`（`stopped`、`duration_ms`）；shell 进程确实没了 |

- 每次任务集合变化，主机还会收到 `background_tasks_changed`，内容是当前全部后台任务的列表。
- 后台任务正常结束会自己唤醒主 agent：没有用户消息，也会多出一次模型请求和一条 `result`。
- 后台 `Bash` 和普通 `Bash` 一样经过 `PreToolUse` 钩子，`tool_input` 里多一个 `run_in_background: true`。是否到 `canUseTool` 也和前台一样：`cat a.txt`、`sleep 3; echo …` 前台后台都不到，带变量的循环到（`decisionReason: "A variable in this command can't be checked before it runs"`）。
- 给模型的结果是 `Command running in background with ID: … Output is being written to: C:\Users\…\AppData\Local\Temp\claude\<项目哈希>\<会话 id>\tasks\<任务号>.output … use Read on that file path`。这个文件在项目之外。

`Monitor`（B4 轮）：

- 入参（类型定义，`sdk-tools.d.ts:2950-2976`）：`description`、`timeout_ms`、`command`（shell 命令，每行输出是一个事件），或者 `ws: {url, protocols}`（打开一个 WebSocket），以及 `allowed_domains`。
- 它是延迟加载的工具，要先经过 `ToolSearch`。钩子看到的 `tool_input` 是 `{"description":"probe ticks","timeout_ms":30000,"command":"for i in 1 2 3; do echo tick$i; sleep 1; done"}`，随后到了 `canUseTool`。
- 它的任务类型也是 `local_bash`，`task_started` 和后台 `Bash` 的长得一样。
- 每一行输出都会唤醒主 agent 一次：三行输出加一次结束，一共多了四次模型请求和四条 `result`。
- `stopTask` 能停，消息和后台 `Bash` 相同。

关掉后台任务（B5 轮，B5c 轮是不设开关的对照，2026-12-23 修复第三轮加的）：

- 设了 `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` 以后，发给模型的工具定义里没有 `run_in_background` 这个参数了，`Bash` 和 `Agent` 都没有。对照轮里两个都有。
- 模型照样传 `run_in_background: true` 的 `Bash` 调用不会执行，结果是 `InputValidationError`，说参数 `run_in_background` 不该出现。
- 传了 `run_in_background: true` 的 `Agent` 调用在前台跑完：`task_started` 里是 `is_backgrounded: false`，主 agent 等子 agent 结束才拿到结果。
- `Monitor` 不受这个开关影响，照样在后台跑，每行输出照样唤醒主 agent。
- 所以流水线步骤的主机带上这个开关（`agent-host/background.ts` 的 `STAGE_ENV`）。内核在步骤里仍然拒绝明确要求后台的调用（`run_in_background` 为 true、"true"、1 等），`Monitor` 和 `Workflow` 一律拒绝。修复第四轮（R-1）起，`Agent`、`Task` 的调用没有这个参数（开关把它去掉了）或写的是 false 时，按前台调用放行：第三轮把这类调用全部拒绝了，步骤里的子 agent 一个都跑不起来。修复第四轮的修复（A4-1）起，带 `isolation` 的 `Agent`、`Task` 调用在任何任务里都被拒绝（`policy::AGENT_REFUSED_KEYS`）：`"worktree"` 让步骤的 Claude Code 自己在用户的仓库上运行 git，实测把仓库 `.git/config` 里相对的 `core.hooksPath` 改成了绝对路径，没有任何工具调用经过内核；`"remote"` 把子 agent 放到云端运行。

## 顺带看到的

- 一次会话里 `system/init` 不止一条，每一轮开始都会再发一次。
- 不传 `thinking` 选项时，主 agent 和子 agent 的请求里是 `thinking: {type: "adaptive", display: "updates"}`，工作流 agent 是 `display: "omitted"`。
- 子 agent 的工具列表里有 `Agent`，也就是能再派子 agent；`task_started` 的 `spawn_depth` 记录层数。
- 技能的文件被解压在 `%TEMP%\claude\bundled-skills\<版本>\<哈希>\` 下，技能正文会让模型去读这个目录。

## 对应用的影响

1. **问答卡**：主机在 `canUseTool` 里遇到 `AskUserQuestion` 时等用户作答，返回 `{behavior: 'allow', updatedInput: {...input, answers, annotations}}`。`answers` 的键必须是问题原文，多选把标签用逗号加空格连成一个字符串，自由文本直接当值，`questions` 必须原样带回。主机现在返回不带 `updatedInput` 的允许，模型只会收到“用户没有回答”。
2. **无人值守时的提问**：内核让钩子返回 `deny` 并写明原因，模型会看到这段原因。内核不能对这个工具返回 `allow` 来省掉用户：`canUseTool` 照样会被调用。内核如果要代答，可以在钩子的 `updatedInput` 里直接给答案。
3. **技能里的命令**：注册 `PreSkillShellCommand` 钩子（`onFailure: 'block'`），把命令按 `Bash` 交给内核。这条路后面没有 `canUseTool`，内核的回答只能是允许或拒绝；要问用户就得在钩子里等，受钩子超时限制。目前带命令的只有 `security-review`，但名单会随 SDK 版本变，钩子要一直在。
4. **是否保留技能**：如果不要技能，白名单里不放 `Skill`，再设 `disableBundledSkills: true`。这样模型调不了，自带技能的 `/名字` 也不再展开，但内置命令（`/init`、`/security-review` 等）仍然会展开。界面不能用 `init.skills` 当“模型能用的技能”清单。
5. **用户文字开头的斜杠**：用户或流水线写的文字只要以 `/` 开头，就可能被 Claude Code 当成命令：改强度、换模型、清空上下文、执行 `security-review` 的命令，内核都不知情。主机发送前要处理开头的 `/`（实测 ` /simplify` 前面加一个空格就按普通文字发出，其他命令没有逐个试），需要的命令由内核自己的控制通道提供。闸门转发的 `effort.level` 和 `model` 可以用来发现不一致。
6. **工具面用白名单**：主机用 `tools` 列出策略认识的内置工具，打开 ultracode 时再加 `Workflow`。`Monitor`、`TaskStop`、`NotebookEdit` 在白名单下仍是延迟加载，要靠 `ToolSearch` 才能用，所以白名单里要留着 `ToolSearch`。内核对不认识的工具名一律拒绝，不再“问用户”。`ade` 的 MCP 工具不受白名单影响。被去掉的工具在钩子之前就被拒绝，审计里不会有记录，这是正常的。
7. **闸门多转发的字段**：`agent_id`、`agent_type`、`effort.level`、`model`，运行时都在。审批请求（`canUseTool`）里没有强度和模型，要靠同一个 `tool_use_id` 和闸门那次对上；它有 `decisionReason`、`blockedPath`、`displayName`、`description`、`mcpServer` 可以放进审批卡。
8. **工作流 agent 属于哪个工作流**：主机要记住 `task_progress.workflow_progress` 里的 `agentId` 和工作流 `task_id` 的对应关系，再转给内核。对应关系可能比第一次工具调用晚到，审批卡要能先显示“工作流 agent”，之后再补上工作流的名字。
9. **打断**：打断之后的 `result` 是 `is_error: true` 加 `terminal_reason: aborted_streaming` 或 `aborted_tools`，界面要显示成“已打断”，不能当作任务出错。挂着的审批会通过 `signal` 自动作废，主机现有的监听够用，内核要把对应的审批卡收掉。打断会停掉子 agent 和工作流，但不会停后台 shell 命令；如果“打断”的意思是全部停下，主机要对剩下的 `local_bash` 任务逐个调用 `stopTask`，否则界面要显示还有命令在跑。`Monitor` 的任务类型也是 `local_bash`，打断时会不会停没有单独测。
10. **后台任务面板**：转发 `task_started`、`task_progress`、`task_updated`、`task_notification`、`background_tasks_changed`。三种任务都能用 `stopTask` 单独停止。后台 `Bash` 的消息里没有命令原文，要用 `tool_use_id` 关联。
11. **会自己开始的轮次**：后台任务结束、`Monitor` 的每一行输出，都会让模型在没有用户消息的情况下再跑一轮。界面和内核的预算都要把这些轮次算进去；无人值守的阶段应当拒绝 `Monitor`。`Monitor` 的 `ws` 参数会打开网络连接，策略要么拒绝，要么按出口白名单检查地址。
12. **项目外的两个目录**：后台任务的输出文件在 `%TEMP%\claude\<项目哈希>\<会话 id>\tasks\`，技能文件在 `%TEMP%\claude\bundled-skills\`，模型会被告知去读它们。策略要对这两处的读取有明确规定，否则每次都落到“读项目外，问用户”。

---

# 第五部分：线上字段和会话控制（任务控制实验 B）

脚本：`tests/probe-controls-b.mjs <空的临时文件夹> [轮次]`。日期 2026-12-22，Agent SDK 0.3.353（内置 Claude Code 2.1.353）。

## 怎么测的

- 做法和前两组一样：本地假模型、随机 key、不联网。环境变量照抄 `agent-host/main.ts` 里 `agentEnv()` 给 Anthropic 官方服务生成的那一套（包括 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`、三个遥测开关和 `CLAUDE_AGENT_SDK_CLIENT_APP`）；第三方的轮次再加上它给第三方加的别名变量和 `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`。
- 假模型可以按脚本返回思考块、指定的用量数字、延迟和错误。需要看"会话还想连哪里"的轮次，把代理换成一个只记录目标、一律拒绝的本地代理。
- 一共 91 轮，每轮 2 到 15 秒。每个请求体都存了下来；下面说的"多了一行""少了一个字段"，是把两轮的请求体逐行对比得到的。
- Claude 模型用 `claude-opus-5-5`，旧模型用 `claude-sonnet-4-5`。第三方用 `deepseek-v4-pro` 和 `deepseek-flash`，这两个名字只代表"SDK 不认识的模型名"，没有连接任何真实服务。
- 读取会话的设置用了 `q.getSettings()` 和 `q.getMemoryDialog()`。这两个方法运行时存在，但不在 SDK 的公开类型里，只适合用来观察。

## B1 快速模式（应用自己的环境）

**结论：在应用的环境里快速模式能用，不需要 `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS`。**

| 环境和设置 | 请求里 | `fast_mode_state` |
|---|---|---|
| 应用环境原样，`settings: {fastMode: true}` | 三轮共 4 个请求都带 `speed: "fast"`，beta 头里有 `fast-mode-2026-02-01` | `on` |
| 再加 `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS=1` | 一样 | `on` |
| 去掉 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`（加不加上面那个开关都一样） | 一样 | `on` |
| 应用环境，不设 `fastMode` | 没有 `speed` | `off`，原因 `sdk_opt_in_required` |
| `claude-sonnet-5-5`，`fastMode: true` | 没有 `speed` | `off` |
| 第三方模型名，`fastMode: true` | 没有 `speed` | `off` |

- 审计里"设了 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 就会被判为不可用"的说法没有复现。
- 应用环境下，整个会话没有向代理发出任何连接（用只记录的代理确认）。
- `fast_mode_state` 和 `fast_mode_disabled_reason` 出现在每一轮的 `system/init` 和 `result` 里。流式输入模式下每一轮开头都会再发一条 `system/init`，以最新一条为准。

运行中切换（`applyFlagSettings`）：

| 调用 | 下一轮的请求 | 下一轮的状态 |
|---|---|---|
| `{fastMode: true}` | 带 `speed: "fast"` | `on` |
| `{fastMode: false}` | 不带 `speed`；beta 头里的 `fast-mode-2026-02-01` 还留着 | `off`，原因 `sdk_opt_in_required` |
| 再 `{fastMode: true}` | 带 `speed: "fast"` | `on` |

服务端拒绝带 `speed: "fast"` 的请求时，SDK 自己退回标准速度，这一轮照常完成，主机不会收到错误：

| 假模型的回答 | SDK 的做法 | 之后的状态 |
|---|---|---|
| 429，`retry-after: 2` | 等 2 秒后原样重试，仍带 `speed: "fast"`。主机收到 `system/api_retry`：`{"attempt":1,"max_retries":10,"retry_delay_ms":2055,"error_status":429,"error":"rate_limit"}` | `on` |
| 429，`retry-after: 3600`，或没有这个头 | 5 毫秒内重试，去掉 `speed`。没有 `api_retry` 消息 | `cooldown`，之后的请求都不带 `speed` |
| 400，消息是 "Fast mode is not enabled…" | 立刻重试，去掉 `speed` | `off`，原因 `preference` |
| 400，消息是 "speed: Extra inputs are not permitted"（每次都拒） | 先原样重试一次；再被拒后去掉 `speed`、`thinking.display`、`context_management` 和对应的 beta 值，继续工作。主机收到 `system/notification`（`key: "plain-mode"`）："Optional API features are off after a refused request. /clear turns them back on." | `off`，原因 `model_not_allowed` |

## B2 思考

请求里的 `thinking` 字段：

| 模型和 `thinking` 选项 | 线上 |
|---|---|
| Claude 模型，不传 | `{"type":"adaptive","display":"updates"}`，beta 头里有 `thinking-display-updates-2026-08-18` |
| Claude 模型，`{type: 'adaptive', display: 'summarized'}` | `{"type":"adaptive","display":"summarized"}` |
| Claude 模型，`{type: 'adaptive', display: 'omitted'}` | `{"type":"adaptive","display":"updates"}`，和不传一样 |
| Claude 模型，`{type: 'enabled', budgetTokens: 4000}` | `{"type":"adaptive","display":"updates"}`，预算被忽略 |
| 旧模型，不传 | `{"type":"enabled","budget_tokens":31999,"display":"updates"}`，请求里没有 `output_config` |
| 旧模型，`enabled` 加预算 4000 | `{"type":"enabled","budget_tokens":4000,"display":"updates"}` |
| 旧模型，`disabled` | `{"type":"disabled"}`，并多出 `temperature: 1` |
| 第三方模型名，`disabled` | 整个 `thinking` 字段不发；`output_config: {"effort":"high"}` 照发 |
| 第三方模型名，`enabled` 加预算 4000 | `{"type":"adaptive"}`，预算被忽略 |
| 第三方模型名，`adaptive` 加 `summarized` | `{"type":"adaptive"}`，`display` 不发 |
| 子 agent 和工作流 agent（Claude 模型） | `{"type":"adaptive","display":"omitted"}` |

- `display: "updates"` 不在公开类型里（类型只有 `summarized` 和 `omitted`，`sdk.d.ts:11615`）。第二组实验的表里把 Claude 模型写成 `thinking: {type: 'adaptive'}`，当时的原始记录里其实也带 `display: "updates"`，应以这里为准。

主机收到的消息（假模型先流式返回一个思考块：两个 `thinking_delta`、一个 `signature_delta`，然后才是工具调用或文本）：

- **每个内容块单独成一条 `assistant` 消息。** 先是一条只含 `thinking` 块的，带思考文本和 `signature`；再是一条只含 `tool_use` 或 `text` 的。两次模型应答一共 4 条 `assistant` 消息。
- 每个 `thinking_delta` 对应一条 `system/thinking_tokens`。`estimated_tokens` 是这个思考块的累计值，`estimated_tokens_delta` 是这一次的增量。delta 自带 `estimated_tokens` 时用它（120、480 得到累计 120、600），不带时按文本长度估算（5、16）。开不开 `includePartialMessages` 都有。
- 开了 `includePartialMessages` 以后，另外收到 `stream_event`（`message_start`、`content_block_start`、`thinking_delta`、`signature_delta`、`content_block_stop`、`message_delta`、`message_stop`）和 `system/status`（`requesting`）。不开就没有这些。
- 思考文本为空、只有签名时（隐藏思考的情况），`assistant` 消息里的 `thinking` 块照样出现，`thinking` 是空字符串。
- 思考文本里的 `<b>not markup</b>` 原样到达主机，SDK 不做任何清理。

回放：

- 下一次请求里，上一条 assistant 消息原样带着思考块，文本和 `signature` 都在，和 `tool_use` 在同一条消息里。Claude 模型和第三方模型名都一样，思考文本为空时也一样。
- Claude 模型（实验性 beta 开着）的请求还带 `context_management: {"edits":[{"type":"clear_thinking_20251015","keep":"all"}]}`。

## B3 ultracode

| 设置 | 请求的变化 |
|---|---|
| Claude 模型，`settings: {ultracode: true}` | 第一条 user 消息里预先装入 workflow-authoring 技能全文，约 1.8 万字符。role 为 system 的那条消息多一行："Ultracode is on: optimize for the most exhaustive, correct answer — not the fastest or cheapest. Use the Workflow tool on every substantive task; token cost is not a constraint. …"。工具表不变（`Workflow` 本来就在），强度不变 |
| 第三方模型名（关了实验性 beta），同样的设置 | 完全一样。`getSettings().applied` 里 `ultracode: true`、`ultracodeAvailable: true` |
| `ultracode: true`，同时 `disallowedTools` 里有 `Workflow` | 工具表里没有 `Workflow`，但上面两处 ultracode 说明都还在。模型照说明去调用时得到："No such tool available: Workflow. Workflow is disabled for this session, in subagents as well as here." |
| 提示词里有 "ultracode"，消息不带 `origin`（主机今天的发法） | 没有变化，关键词不触发 |
| 同上，消息带 `origin: {kind: 'human'}` | 触发。system 消息多一行："The user included the keyword "ultracode", opting this turn into multi-agent orchestration — use the Workflow tool to fulfill the request."，并装入 workflow-authoring 全文 |
| 同上，再加 `workflowKeywordTriggerEnabled: false` | 不触发 |
| `workflowSizeGuideline: 'small'` 或 `'large'` | 只改 `Workflow` 工具说明里的一行："…small — keep workflows under 5 agents…" 或 "…large — keep workflows under 50 agents…"。不设时是 "…default workflow size guideline: medium — keep workflows under 10 agents…"。和 ultracode 开不开无关 |
| `workflowSizeGuideline: 'unrestricted'` | 这一行被去掉 |

并发（工作流脚本里 4 个 agent，假模型每个应答延迟 3 秒）：

| `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` | 同时在途的工作流 agent 请求 | 技能说明里的句子 |
|---|---|---|
| 不设 | 最多 2 | "agent() calls that run on this machine are capped at 2 at a time per workflow" |
| 1 | 1 | capped at 1 |
| 2 | 最多 2：第 1 个单独跑，第 2、3 个一起，第 4 个单独 | capped at 2 |
| 3 | 最多 3 | capped at 3 |
| 4 | 最多 3（见下一条） | capped at 4 |

- 不管上限是多少，第一个 agent 都单独先跑完，其余的才并行。脚本里用 `Promise.all` 还是 `parallel()`，结果一样。
- 这台机器（4 个逻辑核、4 GB 内存）上默认上限是 2，不是审计里引用的 16。默认值看来和机器有关。
- 工作流 agent 的请求用同一个模型和同样的强度，带 `x-claude-code-agent-id`。
- 工作流跑完以后，SDK 会自己再起一轮把完成通知交给主 agent，主机会多收到一条 `result`。

## B4 模型

`setModel()`：

- 在一轮中间调用（放在 `PreToolUse` 钩子里）：调用立刻返回，**同一轮里的下一个请求就用新模型**，不是下一轮才生效。
- 换到本会话没用过的模型时，SDK 先发一个探测请求：新模型名、`max_tokens: 1`、一条内容为 "Hi" 的 user 消息，不带 tools，不是流式。
- 请求里跟着变的：`model`；`max_tokens` 和默认强度按新模型取（不认识的名字是 32000 和 high）；对话末尾追加一条 role 为 system 的消息，例如 "You are powered by the model named Sonnet 5.5. The exact model ID is claude-sonnet-5-5. …"。钩子输入里的 `model`、下一轮 init 的 `model` 也跟着变，`modelUsage` 按模型名分开记。
- 任何字符串都接受：`setModel('gpt-probe-9')` 成功，下一个请求就是这个名字。

`supportedModels()`：

| 环境 | 返回 |
|---|---|
| Claude 模型 | `default`、`opus` 对应 claude-opus-5-5，`fable` 对应 claude-fable-5-2，`sonnet` 对应 claude-sonnet-5-5，`haiku` 对应 claude-haiku-5-5。每行都有 5 档强度和自适应思考；快速模式只有 `default`、`opus`、`fable` |
| 第三方模型名，加上主机设的别名变量 | `default` 对应 `deepseek-v4-pro[1m]`，`opus`、`sonnet` 对应 deepseek-v4-pro，`haiku` 对应 deepseek-flash，**`fable` 仍对应 claude-fable-5-2**。每行都声称支持 5 档强度、自适应思考和自动模式 |
| 第三方模型名，不设别名变量 | 5 行 Claude 模型，再加一行 deepseek-v4-pro，同样声称全部支持 |
| 再加 `ANTHROPIC_DEFAULT_FABLE_MODEL` | `fable` 对应 deepseek-v4-pro |

**模型自己能选到主机没选的模型：**

| 途径 | Claude 会话（主模型 opus-5-5） | 第三方会话（主机的别名变量） |
|---|---|---|
| `Agent` 工具，`model: 'haiku'` | claude-haiku-5-5 | deepseek-flash（`CLAUDE_CODE_SUBAGENT_MODEL` 盖不住它） |
| `model: 'sonnet'`、`'opus'` | claude-sonnet-5-5、claude-opus-5-5 | deepseek-v4-pro |
| `model: 'fable'` | **claude-fable-5-2**，单价是主模型的两倍 | **claude-fable-5-2**，发给第三方服务 |
| `model` 写完整模型名 | 参数校验失败，只接受四个别名（`sdk-tools.d.ts:801`） | 同左 |
| 不带 `model`；`Explore`、`Plan`、`claude` 类型 | 用主模型 | deepseek-v4-pro |
| 工作流脚本 `agent(…, {model: 'haiku'})` | claude-haiku-5-5 | deepseek-flash |
| 工作流脚本 `agent(…, {model: 'claude-3-opus-20240229'})` | **原样发出这个模型名** | **原样发出** |

主机能加的限制（都实测有效）：

| 设置 | 效果 |
|---|---|
| `ANTHROPIC_DEFAULT_FABLE_MODEL=<任务模型>` | `fable` 别名解析到任务模型 |
| `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`，配合 `CLAUDE_CODE_SUBAGENT_MODEL` | `Agent` 派出的子 agent 全部用指定模型，`model` 参数不再起作用 |
| `CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL=<任务模型>` | 工作流 agent 全部用它，脚本里的 `model` 被忽略 |
| `settings: {availableModels: [任务模型, 快速模型]}` | 名单外的模型一律换成任务模型：工作流脚本里的完整模型名、`fable` 别名都被换掉，主机收到 `system/notification`（"Model "fable" is restricted by your organization's settings. Using deepseek-v4-pro instead."）。`setModel` 到名单外的模型被拒绝。`supportedModels()` 不再列出 `fable` |

- `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` 和 `CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL` 这两个名字来自内置可执行文件里的字符串，我读到的类型和文档里没有说明，这里只有实测到的行为。

## B5 上下文

`getContextUsage()` 的返回：

| 轮次 | `maxTokens` | `rawMaxTokens` | `autoCompactThreshold` |
|---|---|---|---|
| Claude 模型 | 400000 | 400000 | 367000 |
| Claude 模型，`CLAUDE_CODE_MAX_CONTEXT_TOKENS=131072` | 400000 | 400000 | 367000 |
| 第三方模型名 | 1000000 | 1000000 | 967000 |
| 第三方，`CLAUDE_CODE_MAX_CONTEXT_TOKENS=131072` | 131072 | 131072 | 98072 |
| 第三方，`CLAUDE_CODE_AUTO_COMPACT_WINDOW=120000` | 120000 | 120000 | 87000 |
| 第三方，两个都设 | 120000 | 120000 | 87000 |
| 第三方模型名带 `[1m]` 后缀 | 1000000 | 1000000 | 967000 |

- SDK 不认识的模型名一律按 100 万的窗口算，带不带 `[1m]` 都一样；带后缀时线上的模型名会去掉后缀。
- 自动压缩阈值总是窗口减 33000。`isAutoCompactEnabled` 每一轮都是 true。
- `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 对 Claude 模型不起作用。
- 请求里的 `max_tokens`：Claude 模型 128000，第三方模型名和旧模型 32000。
- `getContextUsage({detail: 'summary'})` 不发请求。默认的 `'full'` 每次会向 `/v1/messages/count_tokens` 发 14 到 25 个请求。

## B6 会话设置

| 通过 `Options.settings` 传入 | 结果 |
|---|---|
| `crossSessionInbound: 'refuse'`、`disableSkillShellExecution: true` | 接受。`getSettings().effective` 里两个键都在，同一层里的 `ultracode: true` 也生效 |
| 多一个不认识的键 | 这个键原样留在设置层里，其他键照常生效 |
| `crossSessionInbound: 'banana'`（取值不对） | 只有这个键被丢掉，其他键生效，没有任何报错 |
| `disableSkillShellExecution: 'yes'`（类型不对） | **整层设置被丢掉。** 同一层里的 `ultracode: true` 也没有生效。会话照常启动，`result` 是 success，stderr 没有输出；只有 `getSettings().errors` 里有一条：`{"path":"disableSkillShellExecution","message":"Expected boolean, but received string"}` |

运行中的 `applyFlagSettings`：

| 传入 | 结果 |
|---|---|
| 类型不对的值 | 调用被拒绝："apply_flag_settings: nothing in this request was applied and earlier settings stay in force. Fix or remove these invalid settings and send it again: disableSkillShellExecution"。之前的设置保留 |
| 取值不对的枚举，或不认识的键 | 调用成功，行为和启动时一样（前者被丢掉，后者留下） |

- 传递方式：SDK 默认把 settings 作为命令行参数传给 claude.exe（进程列表里能看到 `--settings "{\"ultracode\":true}"`），claude.exe 再把它写进临时文件 `%TEMP%\claude\claude-settings-<哈希>.json`，会话结束后这个文件没有留下。类型里有 `settingsDelivery: 'initialize'` 可以改走标准输入（`sdk.d.ts:2583`），没有实测。
- `crossSessionInbound`：只验证了它被接受，没有测实际收发。类型注释说，设了 `CLAUDE_CONFIG_DIR` 而且不加载用户设置的 SDK 会话，默认就拒收其他配置目录的会话发来的消息（`sdk.d.ts:11139`）。init 消息里有 `messaging_socket_path`（`\\.\pipe\LOCAL\cc-msg-…`），设成 `refuse` 以后这个命名管道仍然存在。

Claude Code 自带的自动记忆：

| 轮次 | 系统提示词 | init 的 `memory_paths.auto` | 配置目录 |
|---|---|---|---|
| 应用今天的环境 | **有一节 "# Memory"**（约 800 token）："You have a persistent file-based memory at `<配置目录>\projects\<工作目录>\memory\`. This directory already exists — write to it directly with the Write tool…"，并要求维护 `MEMORY.md` 索引 | 有 | 已经建好空的 `memory/` 目录 |
| 加 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` | 没有这一节 | 没有 | 没有 `memory/` |
| 加 `settings: {autoMemoryEnabled: false}` | 没有这一节 | 没有 | 没有 `memory/` |

**结论：自动记忆在应用今天的会话里是开着的，两种关法都有效。**

## B7 用量和预算

SDK 用流里的哪些字段：

| 假模型发的 usage | result 里的结果 |
|---|---|
| `message_start` 给输入 1000、缓存写 2000（5 分钟 1500、1 小时 500）、缓存读 30000；`message_delta` 只给输出 700 | 输入 1000、输出 700、缓存写 2000（拆分 1500 和 500）、缓存读 30000；`costUSD` 0.0355 |
| `message_start` 全是 0；`message_delta` 给全部四个数 | 四个数都取自 `message_delta`；没有拆分，缓存写全按 5 分钟的价算；`costUSD` 0.034 |
| 两处给不同的数（输入 1000 对 5000，缓存写 2000 对 6000，缓存读 30000 对 70000） | **以 `message_delta` 为准**：5000、6000、70000；`costUSD` 0.078 |

- `modelUsage` 按线上的模型名分组，每组有 `inputTokens`、`outputTokens`、`cacheReadInputTokens`、`cacheCreationInputTokens`、两个拆分字段、`costUSD`、`contextWindow`、`maxOutputTokens`、`canonicalModel`、`provider`、`costBasis`。`total_cost_usd` 是各组之和，跨轮累计。
- 从结果反推出的单价（美元每百万 token）：opus-5-5 输入 4、输出 20、缓存读 0.2、5 分钟缓存写 5、1 小时缓存写 8。
- **不认识的模型名，费用不是零。** SDK 用一套兜底价：输入 5、输出 25、缓存读 0.5、缓存写 6.25 和 10，并把 `costBasis` 标成 `"unknown"`（Claude 模型是 `"list"`）。同样的用量，opus-5-5 算出 0.0355 美元，deepseek-v4-pro 算出 0.051875 美元。不设别名变量时兜底价是输入 4、输出 20。

`maxBudgetUsd: 1`，假模型每次应答报 200 万输入、10 万输出：

| 轮次 | 发生了什么 |
|---|---|
| Claude 模型，主 agent 自己超 | 第一个应答之后就停，只发了 1 个请求。`result`：`subtype: "error_max_budget_usd"`、`is_error: true`、`terminal_reason: "budget_exhausted"`、`errors: ["Reached maximum budget ($1)"]`、`total_cost_usd: 10`。之后再发消息，立刻得到同样的 result，不再发请求 |
| 第三方模型名 | 一样会停，按兜底价算出 12.5 美元 |
| 只有子 agent 报大用量（同步运行的子 agent） | 子 agent 的第一个应答之后，整个会话以 `error_max_budget_usd` 结束。`total_cost_usd` 10.00034，把子 agent 的用量算在内。子 agent 在这之后还多发了一个请求 |
| 只有工作流 agent 报大用量（后台运行） | stderr 输出 "Budget limit reached ($10.00 of $1); stopping background agents."，工作流 agent 被停掉。当时已经结束的那一轮，result 仍是 success（`total_cost_usd` 10.00068）；下一轮立刻 `error_max_budget_usd` |

- 预算是应答回来以后才检查的，所以至少会超出一个请求的量。
- 会话以出错的 result 收尾时，`query()` 的迭代最后会抛出异常："Claude Code returned an error result: Reached maximum budget ($1)"。

## B8 请求

访问的地址：

- 应用环境下，一个包含读文件、子 agent、工作流、`supportedModels()` 和 `getContextUsage()` 的会话只访问两个地址，都在 `ANTHROPIC_BASE_URL` 下：`POST /v1/messages?beta=true` 和 `POST /v1/messages/count_tokens?beta=true`。后者只在 `getContextUsage` 的 full 模式下出现。没有向代理发出任何连接。第三方环境也一样。
- `/v1/messages` 上除了对话请求，还有换模型时的探测请求（见 B4）。
- 去掉 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 以后多出两样：每轮一个生成标题的请求（不带 tools，`output_config.format` 是一个 JSON schema，用主模型）；以及一次经代理的 `CONNECT api.anthropic.com:443`，它不走 `ANTHROPIC_BASE_URL`。这个连接被探测用的代理拒绝了，用途没有看到。

`/v1/messages` 的请求头（主 agent、子 agent、工作流 agent 的名字完全相同，只差 `x-claude-code-agent-id`）：

| 请求头 | 实测的值 | 说明 |
|---|---|---|
| `x-api-key` | 任务令牌 | 没有 `authorization` 头 |
| `x-claude-code-session-id` | 会话 id | **标识会话**，和 init 的 `session_id` 相同 |
| `x-claude-code-agent-id` | agent id | 只有子 agent 和工作流 agent 的请求有，标识是哪个 agent |
| `user-agent` | `claude-cli/2.1.353 (external, sdk-ts, agent-sdk/0.3.353, client-app/secure-ade/0.1.0)` | 带应用的名字和版本 |
| `x-client-app` | `secure-ade/0.1.0` | 来自 `CLAUDE_AGENT_SDK_CLIENT_APP` |
| `x-app` | `cli` | |
| `x-stainless-os`、`-arch`、`-lang`、`-runtime`、`-runtime-version`、`-package-version` | `Windows`、`x64`、`js`、`node`、`v26.12.1`、`0.128.0` | 透露操作系统和架构，不能区分具体机器 |
| `x-stainless-retry-count`、`x-stainless-timeout` | `0`、`600` | |
| `anthropic-version` | `2023-06-01` | |
| `anthropic-dangerous-direct-browser-access` | `true` | |
| `anthropic-beta` | 见下 | |
| `accept`、`content-type`、`accept-encoding`、`connection`、`host`、`content-length` | | |

`anthropic-beta` 的值：

- Claude 模型，主 agent：`claude-code-20250219`、`interleaved-thinking-2025-05-14`、`context-management-2025-06-27`、`per-turn-control-2026-07-01`、`mid-conversation-tool-changes-2026-07-01`、`thinking-token-count-2026-05-13`、`advanced-tool-use-2025-11-20`、`effort-2025-11-24`、`thinking-display-updates-2026-08-18`。开快速模式再加 `fast-mode-2026-02-01`。
- 子 agent 和工作流 agent：同上，少一个 `thinking-display-updates-2026-08-18`。
- 第三方模型名（关了实验性 beta）：只有 `claude-code-20250219`、`interleaved-thinking-2025-05-14`、`effort-2025-11-24`。
- `count_tokens`：多一个 `token-counting-2024-11-01`。

请求体里的标识：

- `metadata.user_id` 是一个 JSON 字符串：`{"device_id":"<64 位十六进制>","account_uuid":"","session_id":"<会话 id>","cc_entrypoint":"sdk-ts"}`。
- `device_id` 就是配置目录里 `.claude.json` 的 `userID`，第一次启动时随机生成。三个不同的配置目录得到三个不同的值，所以它标识的是"这个配置目录"，不是硬件。`.claude.json` 里另有 `machineID`，同样每个目录不同，请求里没有出现。
- 系统提示词的第一块是 `x-anthropic-billing-header: cc_version=2.1.353.<3 位>; cc_entrypoint=sdk-ts;`，后 3 位随第一条用户消息变化。
- 环境说明里有工作目录的完整路径（其中有 Windows 用户名）和操作系统版本。
- 以上这些在第三方会话里同样会发出去。

## B9 强度修改在线上的样子

| 情况 | `applyFlagSettings({effortLevel})` 之后 |
|---|---|
| Claude 模型，实验性 beta 开着 | **两处都有。** 顶层 `output_config.effort` 是当前值。另外，`messages` 里 role 为 system 的条目自己带 `output_config`：会话开头那条带初始强度，每次改强度会在下一轮的 user 消息后面追加一条 `{"role":"system","content":[],"output_config":{"effort":"high"}}`，旧的条目保留 |
| 同上，在一轮中间改 | 本轮剩下的请求不变，顶层和条目都还是旧值。但 `PreToolUse` 钩子输入里的 `effort.level` 已经是新值，和线上不一致。（这次探测在下一轮之前又改了一次，没有直接看到它在下一轮生效。） |
| Claude 模型加 `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`，或第三方模型名 | 只有顶层 `output_config.effort`，没有带 `output_config` 的 system 条目。在一轮中间改，下一个请求就变 |
| `effortLevel: 'max'` | 原样发 `max`，第三方模型名也一样 |
| `effortLevel: null` | 回到模型默认：Claude 模型 medium，不认识的模型名 high |

- 对应的 beta 值是 `per-turn-control-2026-07-01`。它从第一个请求起就在，不是改强度时才加。审计里写的 `mid-conversation-output-config-2026-07-01` 没有出现过。
- `init.effort` 仍然一直是空的。`getSettings().applied.effort` 能读到当前值。

`CLAUDE_CODE_EXTRA_BODY`（一段 JSON；这几轮主机传的 `Options.effort` 是 low）：

| 里面的键 | 线上 |
|---|---|
| `model` | **顶层 `model` 被换掉**，主 agent 和子 agent 的请求都是。SDK 的记账仍按原来的模型 |
| `output_config: {effort: 'max'}` | 顶层变成 max，盖过主机传的 low。system 条目上的 `output_config` 还是 low |
| `output_config: {task_budget: …}` | 和 SDK 的值合并：`{"task_budget":{…},"effort":"low"}` |
| `thinking: {type: 'disabled'}` | 顶层 `thinking` 被换掉 |
| `speed: 'fast'` | 被加进请求。会话并没有开快速模式，beta 头里也没有对应的值 |
| `max_tokens`、`metadata` | 被换掉 |
| 其他任意键 | 原样加进请求体。`anthropic_beta` 也只是成了请求体里的一个键，没有进请求头 |

## 顺带看到的

- **`messages` 里有 role 为 system 的条目。** Claude 模型和第三方模型名都有（第二条就是环境说明），关了实验性 beta 也有；只有旧模型没有。换模型、改强度、打开 ultracode 都是往这种条目里写。
- SDK 被 400 拒绝后的做法，因字段而异：

  | 被拒的请求 | SDK 的做法 |
  |---|---|
  | 带 `context_management` | 立刻去掉它和对应的 beta 值重试，之后都不带 |
  | 带 role 为 system 的条目（第三方模型名） | 立刻改回不带这种条目的写法重试，之后都不带。主机收到 `system/per_turn_effort_changed`（`per_turn_effort_active: false`） |
  | 带 `output_config`（第三方模型名） | **不会自己去掉。** 这一轮以 "API Error: 400 output_config: Extra inputs are not permitted" 结束：`subtype: "success"`、`is_error: true`、`terminal_reason: "api_error"` |

- 91 轮里对话请求体出现过的顶层键：`model`、`messages`、`system`、`tools`、`metadata`、`max_tokens`、`thinking`、`output_config`、`context_management`、`stream`、`speed`、`temperature`。`tools` 的条目可能带 `defer_loading`。
- 主机今天没有处理、但会收到的消息：每轮一条的 `system/init`、`system/thinking_tokens`、`system/notification`、`system/informational`、`system/status`、`system/per_turn_effort_changed`、`system/task_started`、`task_progress`、`task_updated`、`task_notification`、`background_tasks_changed`，以及 `result` 的 `error_max_budget_usd`。
- 子 agent 和工作流的输出文件写在 `%TEMP%\claude\<哈希>\<会话 id>\tasks\` 下面，不在任务的配置目录里。配置目录里有 `.claude.json`、`backups/`、`plugins/`、`sessions/` 和 `projects/<工作目录>/` 下的对话记录。

## 对应用的影响

1. **快速模式可以直接做。** 主机不用加 `CLAUDE_CODE_SKIP_FAST_MODE_NETWORK_ERRORS`，设计草案 3.3 里那一句应删掉。状态读每一轮 init 和 result 里的 `fast_mode_state`（`on`、`cooldown`、`off`）和原因。被限流或被拒时 SDK 自己退回标准速度，任务不会失败，界面只需要显示"冷却中"或"已关闭"。SDK 对不支持的模型和第三方模型名本来就不发 `speed`，但网关仍要对第三方去掉它，因为主机不可信。
2. **思考显示要显式传 `thinking: {type: 'adaptive', display: 'summarized'}`。** 不传时线上是公开类型之外的 `updates`。`translate()` 要处理单独成条的思考消息和 `system/thinking_tokens`，思考文本只按纯文本显示。"关闭思考"和"思考预算"只对旧模型有意义：在 opus-5-5 上两者都被忽略，对第三方模型名"关闭"是整个字段不发。界面只在能力表允许时显示这两项。
3. **网关不能动 assistant 消息里的思考块。** Anthropic 路由必须把文本和 `signature` 原样转发；OpenAI 格式的翻译要决定怎么处理回放的思考块。
4. **ultracode 和 `Workflow` 的禁用不能同时设。** 否则模型被要求使用一个不存在的工具。`disallowedTools` 是启动参数，运行中改不了（这一点没有实测），所以如果要支持运行中打开 ultracode，启动时就不能禁 `Workflow`，改由内核策略在 ultracode 关闭时拒绝它。打开 ultracode 的代价是每个任务的第一条消息多约 1.8 万字符。
5. **ultracode 对第三方模型名同样生效，SDK 不拦。** 是否开放由我们的能力表决定。并发上限用 `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS`，实测有效；不设时的默认值随机器不同，内核应当总是显式设置。`workflowSizeGuideline` 只是工具说明里的一句话，不是限制。
6. **关键词触发今天不会发生**，因为主机发的消息没有 `origin`。以后给消息加 `origin: {kind: 'human'}` 时，必须同时设 `workflowKeywordTriggerEnabled: false`。
7. **模型能自己选模型，网关必须按任务检查 `model`。** 途径有三条：`Agent` 工具的 `fable` 别名，工作流脚本里的任意模型名，以及不可信主机的 `setModel` 或 `CLAUDE_CODE_EXTRA_BODY`。建议把"网关只放行任务选定的模型"从 P1 提到和 ultracode 同时上线。名单里要有快速模型，因为 `haiku` 别名会用到它；换模型时的 "Hi" 探测请求也会经过网关。
8. **主机同时加三样限制：** `ANTHROPIC_DEFAULT_FABLE_MODEL`、`settings.availableModels`、`CLAUDE_CODE_WORKFLOW_SUBAGENT_MODEL`。这样模型选错时得到的是清楚的提示，而不是网关的拒绝。
9. **`setModel` 从下一个请求起生效**，界面文案不要写"下一轮"。强度在 Claude 模型上不会在一轮中间变，在第三方模型名上是下一个请求就变。
10. **`supportedModels()` 对第三方不可信。** 它给每个不认识的模型都填上"支持全部强度、自适应思考"。第三方的档位只能查我们自己的能力表。
11. **第三方必须设 `CLAUDE_CODE_MAX_CONTEXT_TOKENS`。** 否则 SDK 按 100 万的窗口算，自动压缩要到 96.7 万 token 才触发，远超多数第三方模型的窗口。`[1m]` 后缀对不认识的模型名没有作用。上下文环用 `getContextUsage({detail: 'summary'})`，不要用默认的 full。
12. **设置层会整层静默失效，主机要自己把关。** 传之前校验类型；启动后确认这一层已生效，没生效就停止任务。否则一个类型错误会让 `crossSessionInbound`、`disableSkillShellExecution` 一起失效，而会话照常运行。运行中的 `applyFlagSettings` 会明确拒绝，要 catch 并回报内核。
13. **关掉自带的自动记忆。** 它现在是开着的，会让模型往配置目录里写记忆文件，绕开内核的记忆审核。环境变量 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` 和 `settings.autoMemoryEnabled: false` 都设：前者不依赖设置层是否生效。
14. **`maxBudgetUsd` 只能当辅助。** 它能停住会话，子 agent 和工作流的用量也算在内；但它按 SDK 自带的价格算，第三方按兜底价算（输入 5、输出 25 美元），而且是事后检查。审计里"第三方上限可能永远不触发"不准确：会触发，只是金额是错的。内核侧计量仍然必须做。
15. **网关解析用量时两处都要读。** 输入和缓存的数字先取 `message_start`，`message_delta` 里有就以它为准；输出取 `message_delta`。
16. **主机要把"出错的 result 之后迭代抛异常"当作正常结束。** `main.ts` 里 `run()` 抛出的任何异常现在都会报成 fatal。预算用尽和 API 报错都会走到这里。
17. **强度钳制要改两处。** 顶层 `output_config.effort` 和每个 system 条目上的 `output_config.effort` 都要钳，否则在 Claude 模型上钳不住。设计草案 3.0 里"用钩子输入的 `effort.level` 知道实际强度"不可靠，以网关看到的为准。
18. **`CLAUDE_CODE_EXTRA_BODY` 能换掉 `model`、`thinking`、`speed`、`effort`、`max_tokens`。** `agentEnv()` 用的是白名单，正常情况下没有这个变量，但内核不能假设。网关对 `model` 查名单，对强度钳制，对不允许的 `speed` 去掉。
19. **网关要认识 role 为 system 的消息。** OpenAI 格式的翻译要把它转成 system 消息，并读出它上面的 `output_config`。Anthropic 兼容的第三方如果拒绝它，SDK 会自己重试一次；但 `output_config` 被拒时 SDK 不会自愈，任务直接失败，所以网关要按能力表去掉或改写 `output_config` 和 `thinking`。
20. **转发给第三方之前去掉标识。** 去掉 `x-claude-code-session-id`、`x-claude-code-agent-id`、`x-client-app`、`x-stainless-*`，改写 `user-agent`，去掉或改写 `metadata.user_id`。agent id 先记进账再去掉。`device_id` 每个配置目录一个：每个任务用新的配置目录时它不能跨任务关联，复用配置目录时它就是稳定的安装标识。
21. **清理记录时别漏掉临时目录。** 子 agent 和工作流的输出在 `%TEMP%\claude\` 下，不在任务的配置目录里。设置内容默认会出现在 claude.exe 的命令行上，可以考虑 `settingsDelivery: 'initialize'`（待验证）。
