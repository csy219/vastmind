# VastMind

面向真实代码仓库的 Coding Agent，首版是本地 CLI。架构与开发规范见 [CLI 架构定稿.md](CLI%20架构定稿.md)，修订意见见 [VastMind-架构修订清单.md](VastMind-架构修订清单.md)。

## 进度

| 步骤 | 内容 | 状态 |
|---|---|---|
| 1 | 工程骨架与原生工具 | 完成 |
| 2 | 首条开发闭环（模型、权限模式、指令文件、非交互输出） | 完成，已用真实模型（deepseek-flash）联调通过 |
| 3 | 持久化与用户控制（会话记录、基线快照、diff 与撤销、恢复、两段式 Ctrl+C、交互式会话、上下文压缩与预算） | 代码完成，已通过自动化测试；交互模式和压缩尚未用真实模型联调 |
| 4 | 可复现评测（30 道自编题，自动判分，对比报告） | 完成框架、题库自检和真实模型全量跑分；开发集 54/54，保留集 32/36，合计 86/90（95.6%）；[基线报告与已知失败](evals/results/README.md) |
| 5 | MCP | 未开始 |
| 6 | 记忆与技能 | 已实现本地知识库、项目/全局记忆、技能草稿审核、任务检索、管理命令与幂等恢复；编译和 7 项局部检查通过，未做真实模型联调；[使用说明](docs/knowledge.md) |
| 7 | RSI | 未开始 |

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

| 命令 | 作用 |
|---|---|
| `vastmind` | 交互模式：先清屏显示欢迎页，接连下任务，回答边生成边显示，Markdown 渲染成终端样式；`/help` 查看斜杠命令 |
| `vastmind run "任务"` | 执行一次任务，支持 `--output-format json\|stream-json` |
| `vastmind resume <id>` | 恢复被中断或被预算拦住的任务 |
| `vastmind sessions` | 列出任务 |
| `vastmind eval run` | 评测：用固定的 30 道题考 VastMind，详见 evals/README.md |
| `vastmind doctor` | 检查配置，并测试接口是不是真的流式输出（是接口一次性返回，还是模型在先思考） |
| `vastmind memory` / `vastmind skill` | 管理记忆与技能：查询、保存、版本、导入导出，技能需人工审核 |
| `vastmind knowledge on\|off\|status` | 设置或查看当前项目持久化的知识开关；本次运行可用 `--no-knowledge` |
| `vastmind diff [id]` / `vastmind undo [id]` | 查看或撤销一个任务的改动 |

预算与窗口：`--max-steps`、`--max-tokens`、`--max-minutes`、`--max-cost`（需在用户配置里填 `pricing`）、`--context-window`（默认 64000，按你的模型调大）。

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
