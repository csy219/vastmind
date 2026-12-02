# VastMind

面向真实代码仓库的 Coding Agent，首版是本地 CLI。架构与开发规范见 [CLI 架构定稿.md](CLI%20架构定稿.md)，修订意见见 [VastMind-架构修订清单.md](VastMind-架构修订清单.md)。

当前专注独立 CLI，不接入 Aurora，MCP 已取消。已加入可选 Docker Linux 沙箱，默认仍在本机执行；RSI 默认在隔离副本修改自身允许范围内的 TypeScript 源码，经编译、配对评测、人工审核后切换程序版本。

## 进度

| 步骤 | 内容 | 状态 |
|---|---|---|
| 1 | 工程骨架与原生工具 | 完成 |
| 2 | 首条开发闭环（模型、权限模式、指令文件、非交互输出） | 完成，已用真实模型（deepseek-flash）联调通过 |
| 3 | 持久化与用户控制（会话记录、基线快照、diff 与撤销、恢复、两段式 Ctrl+C、交互式会话、上下文压缩与预算） | 代码完成，已通过自动化测试；交互模式和压缩尚未用真实模型联调 |
| 4 | 可复现评测（30 道自编题，自动判分，对比报告） | 完成框架、题库自检和真实模型全量跑分；开发集 54/54，保留集 32/36，合计 86/90（95.6%）；[基线报告与已知失败](evals/results/README.md) |
| 5 | MCP | 已取消，不属于当前开发范围；保留编号便于追溯 |
| 6 | 记忆与技能 | 已实现本地知识库、项目/全局记忆、技能草稿审核、任务检索、管理命令与幂等恢复；编译和 7 项局部检查通过，未做真实模型联调；[使用说明](docs/knowledge.md) |
| 7 | RSI | 已接入源码修改、Docker 编译与候选独立执行、外部判分、审核发布与稳定启动器回滚；真实容器局部检查通过，未运行收费配对评测或采用真实候选；[使用说明](docs/rsi.md) |
| 基础扩展 | Docker 沙箱 | 已实现副本文件工具、断网命令、工作卷恢复、diff/应用/撤销；真实 Docker 局部检查通过，详见 [沙箱说明](docs/sandbox.md) |

## 第 1 步包含什么

- 工作区解析与路径边界（`src/workspace/`）：处理 `..`、符号链接、目录联接、Windows 大小写。
- 六个工具（`src/tools/`）：读、搜、写、补丁、命令、Git 只读。
- 权限检查与统一执行入口（`src/core/`）：读搜自动允许，写和命令询问，危险命令默认拒绝。
- 调试命令 `vastmind tool`：不经过模型，直接调用工具。

命令工具在 Windows 下用 PowerShell 执行，其他系统用 sh。子进程只拿到白名单环境变量。

## 使用

模型地址、模型名、密钥只从用户级配置、环境变量或命令行读取，仓库里的配置文件不能决定它们。Key 只从环境变量读：

```powershell
$env:VASTMIND_BASE_URL = "https://接口地址/v1"
$env:VASTMIND_MODEL = "模型名"
$env:VASTMIND_API_KEY = "你的key"
```

以上环境变量仅设置当前 PowerShell 会话；若 Key 已保存为 Windows 用户环境变量，新终端会自动继承，无需每次输入。程序不会从项目配置读取 Key。

首次从源码安装并注册终端命令：

```powershell
npm install
npm run build
npm link
```

在要开发的项目目录运行 `vastmind`，或指定目录：

```powershell
vastmind --cwd "D:\你的项目"
```

修改源码后执行 `npm run build`，退出旧会话并重新启动即可加载更新。评测题库需要 Node.js 22.18 或更高版本，建议直接使用符合该要求的 Node.js。

| 命令 | 作用 |
|---|---|
| `vastmind` | 交互模式：先清屏显示欢迎页，接连下任务，回答边生成边显示，Markdown 渲染成终端样式；`/help` 查看斜杠命令 |
| `vastmind run "任务"` | 执行一次任务，支持 `--output-format json\|stream-json` |
| `vastmind resume <id>` | 恢复被中断或被预算拦住的任务 |
| `vastmind sessions` | 列出任务 |
| `vastmind eval run` | 评测：用固定的 30 道题考 VastMind，详见 evals/README.md |
| `vastmind doctor` | 检查配置，并测试接口是不是真的流式输出（是接口一次性返回，还是模型在先思考） |
| `vastmind --sandbox docker` | 在 Docker Linux 工作副本执行，原项目不自动改变 |
| `vastmind sandbox` | 准备镜像、查看副本、联网准备依赖、应用、撤销和清理 |
| `vastmind rsi` | 生成工作方法候选、沙箱检查、配对评测、审核采用和回滚；先 `evaluate --dry-run` 看计划 |
| `vastmind memory` / `vastmind skill` | 管理记忆与技能：查询、保存、版本、导入导出，技能需人工审核 |
| `vastmind knowledge on\|off\|status` | 设置或查看当前项目持久化的知识开关；本次运行可用 `--no-knowledge` |
| `vastmind diff [id]` / `vastmind undo [id]` | 查看或撤销一个任务的改动 |

预算与窗口：`--max-steps`、`--max-tokens`、`--max-minutes`、`--max-cost`（需在用户配置里填 `pricing`）、`--context-window`（默认 64000，按你的模型调大）。

## 终端使用提示

- 输入 `/` 立即弹出命令菜单，继续输入字母实时筛选；↑↓ 选择、Tab 补全、Esc 收起。Enter 在命令尚未完整时先确认候选，再按 Enter 执行。
- `/help` 或 `?` 打开文字指南；`/help memory`、`/help skill` 查看操作示例。提示与管理命令在本地处理，不调用模型。
- `/clear` 清空当前对话和屏幕，并重新显示欢迎框、工作区、模型和提示；长期记忆与 `/sessions` 中的历史任务保留。
- Ctrl+C 停止当前任务；需要继续时使用 `vastmind sessions` 查 ID，再运行 `vastmind resume <id>`。

## 记忆与技能快速上手

记忆保存事实和偏好，技能保存可复用方法。默认项目级，可明确选择全局：

```powershell
vastmind memory add "回答偏好" --content "简短中文回答" --scope global
vastmind memory add "项目约定" --content "修改 CLI 时同步更新帮助说明"
vastmind memory list
vastmind skill add "新增命令" --file .\skill.md --summary "新增 CLI 子命令时使用"
vastmind skill review <技能ID>
```

`skill.md` 是你准备的 Markdown 步骤文件。技能添加后为草稿，用户审核当前版本后才可使用，修改后需要重新审核。模型可以提议记忆和技能草稿，不能自行审核技能。任务开始按相关性加载少量记忆及技能目录，全文按需读取。

交互中使用 `/memory`、`/skill` 查看指南，`/knowledge used` 查看本次用了哪些知识。`--yes` 和 `acceptEdits` 不自动授权长期知识写入；非交互时可显式用 `--allow memory_save` 或 `--allow skill_propose`。详见 [记忆与技能使用说明](docs/knowledge.md)。

| 本地数据 | 默认位置 | 用途 |
|---|---|---|
| 会话与动作 | `~/.vastmind/vastmind.db` | 对话、工具调用、命令回执、断点恢复 |
| 长期知识 | `~/.vastmind/knowledge.db` | 记忆、技能、版本、审核、幂等写入记录 |
| 文件快照 | `~/.vastmind/shadow/` | diff、撤销与工作区核对 |
| 大段输出 | `~/.vastmind/output/` | 完整工具输出，可配置位置 |

数据库不可用会提示降级；断点恢复依赖已保存记录及实际文件状态，不代表能从任意命令执行到一半的位置继续。

## 开发

需要 Node.js 20 或更高版本。

```powershell
npm install
```

```powershell
npm test
```

```powershell
npm run typecheck
```

调试命令示例（参数较复杂时用 `@文件` 传 JSON，避开 PowerShell 的引号转义）：

```powershell
npx tsx src/cli/index.ts tool search '{"glob":"src/**/*.ts"}'
```

`tool` 命令的退出码：0 成功，1 出错，2 用法错误，3 被拒绝，4 超时。
`run` 和 `resume` 的退出码：0 完成，1 出错，2 用法或配置错误，5 改了文件但未验证，6 被步数、token、时间、费用或上下文限制拦住，130 被中止。
