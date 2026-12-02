<div align="center">

![VastMind](docs/assets/hero.svg)

**在终端里理解代码、实施修改，并带着证据交付。**

![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/Node.js-22.18%2B-43853D?style=flat-square&logo=nodedotjs&logoColor=white)
![CLI](https://img.shields.io/badge/Interface-Terminal-0F172A?style=flat-square)
![Docker](https://img.shields.io/badge/Execution-Host%20%7C%20Docker-2496ED?style=flat-square&logo=docker&logoColor=white)
![Stage](https://img.shields.io/badge/Stage-Experimental-F59E0B?style=flat-square)

[快速开始](#快速开始) · [终端体验](#终端体验) · [七个能力模块](#七个能力模块) · [沙箱](docs/sandbox.md) · [记忆与技能](docs/knowledge.md) · [源码级 RSI](docs/rsi.md)

</div>

## 一个终端，一条开发闭环

VastMind 是独立运行的 CLI Coding Agent。你描述目标，它读取项目、调用工具、修改代码、运行检查，再展示结果。支持 OpenAI 兼容模型接口；任务、工具动作和检查记录保存在本机。

<table>
<tr>
<td width="33%"><b>🛠️ 真正操作代码</b><br/>读取、搜索、写入、补丁、命令、Git 与任务清单。</td>
<td width="33%"><b>⏯️ 随时停止和继续</b><br/>会话记录、工作区快照、diff、撤销与中断恢复。</td>
<td width="33%"><b>📦 先在副本里做</b><br/>可选 Docker Linux 沙箱，确认后才应用到原项目。</td>
</tr>
<tr>
<td><b>🧠 记住有用的事</b><br/>项目记忆、全局偏好、技能草稿与人工审核。</td>
<td><b>📊 用结果说话</b><br/>固定题库、独立判分、重复运行、版本报告对比。</td>
<td><b>🧬 尝试改进自己</b><br/>源码候选在沙箱编译和评测，审核后切换，可回滚。</td>
</tr>
</table>

## 终端体验

![终端界面示意](docs/assets/terminal.svg)

*界面为功能示意，实际内容随终端宽度、模型和配置变化。*

```text
❯ 修复分页最后一页少一条的问题，保留已有改动

  读取相关代码 → 实施补丁 → 运行检查 → 展示结果与 diff
```

| 想做什么 | 怎么操作 |
|---|---|
| 布置任务 | 直接输入中文需求，回车开始 |
| 不记得命令 | 输入 `/` 立即展开菜单，继续输入字母筛选 |
| 选择命令 | ↑↓ 选择、Tab 补全、Esc 收起 |
| 管理知识 | `/memory add`、`/memory remove` 等回车后按提问操作 |
| 查看说明 | `/help`、`?`，或 `/help skill` |
| 清空当前对话 | `/clear`，保留欢迎框、长期知识和历史任务档案 |
| 中断任务 | Ctrl+C；之后用 `vastmind resume <id>` 继续 |

指南和管理命令在本地处理，不调用模型。普通任务和 RSI 的模型阶段会产生接口用量。

## 快速开始

推荐 **Node.js 22.18+**，兼容当前 TypeScript 评测题库。CLI 声明最低 Node.js 20；Docker 仅在启用沙箱时需要。

**① 从源码安装**

```powershell
npm install
npm run build
npm link
```

**② 配置模型**

```powershell
$env:VASTMIND_BASE_URL = "https://你的接口地址/v1"
$env:VASTMIND_MODEL = "你的模型名"
$env:VASTMIND_API_KEY = "你的 API Key"
```

上面只设置当前 PowerShell 会话。Windows 用户环境变量中已保存的值会由新终端继承。模型地址与名称也可放在用户配置 `~/.vastmind/config.json`；Key 只从环境变量读取，项目配置不能指定模型接口。

**③ 在项目中开工**

```powershell
vastmind --cwd "D:\你的项目"
```

单次任务与恢复：

```powershell
vastmind run "定位并修复测试失败，说明改动和检查结果"
vastmind sessions
vastmind resume <会话ID>
```

想减少逐次确认，可用 `vastmind -y`。它自动批准常规文件与命令操作，内置拒绝规则仍有效；长期知识写入、技能审核、沙箱应用和联网依赖准备有各自的授权要求。宿主模式的命令实际在本机执行。

## 七个能力模块

| 步骤 | 模块 | 当前交付 |
|:---:|---|---|
| **01** | **工程与原生工具** | 工作区识别、路径边界、读搜改、命令、Git、权限执行入口 |
| **02** | **编码核心** | 模型适配、工具循环、项目指令、流式交互、完成检查 |
| **03** | **会话与用户控制** | SQLite、动作回执、快照、diff、撤销、停止恢复、上下文压缩与预算 |
| **04** | **可复现评测** | 30 道 TypeScript 自编题、开发/保留集、独立判分与对比报告 |
| **05** | **Sandbox** | Docker 副本、默认断网、资源限制、恢复、改动应用与撤销 |
| **06** | **Memory & Skills** | 项目/全局知识、按需检索、技能审核、版本与导入导出 |
| **07** | **源码级 RSI** | 修改源码候选、Docker 编译与独立执行、外部评分、人工审核、发布和回滚 |

这是实现进度，不代表所有场景已验收：沙箱与源码 RSI 已做真实容器局部检查；RSI 尚未运行完整收费配对评测或采用真实改进候选，Windows 专属行为也不能由 Linux 检查证明。长对话压缩等场景的真实模型验证仍有限。

## 从输入到交付

```mermaid
flowchart LR
    U[你的需求] --> CLI[终端交互]
    CLI --> CORE[编码核心]
    KNOW[记忆与已审核技能] --> CORE
    CORE <--> MODEL[模型接口]
    CORE --> TOOLS[权限与工具执行]
    TOOLS --> HOST[本机工作区]
    TOOLS --> BOX[Docker 独立副本]
    HOST --> RESULT[检查结果与改动]
    BOX --> RESULT
    RESULT --> CLI
    CORE <--> STORE[(会话与执行记录)]
```

沙箱中的改动需要你明确应用才写回原项目；默认 host 模式会直接修改当前工作区。断点恢复依靠已保存动作和实际文件状态，不代表能从任意命令的中间位置继续。

## 05 · Sandbox：先在副本里完成

```powershell
vastmind sandbox doctor
vastmind sandbox prepare
vastmind --cwd "D:\你的项目" --sandbox docker -y
```

```text
原项目 ──过滤复制──▶ 专属工作卷 ──断网执行──▶ diff
                                              │
                                        你确认应用
                                              ▼
                                            原项目
```

运行使用 Linux/sh、非 root、2 CPU / 2 GiB 内存限制，不挂载宿主项目目录、Key 或 Docker socket。准备镜像和公开 npm 依赖单独联网。没有磁盘硬配额；Docker 也不是绝对安全的恶意代码隔离环境。

```powershell
vastmind sandbox list
vastmind sandbox diff <id>
vastmind sandbox apply <id>
vastmind sandbox undo <id>
vastmind sandbox clean <id>
```

[查看沙箱使用说明与限制 →](docs/sandbox.md)

## 06 · Memory & Skills：经验留给下一次

**记忆保存事实，技能保存方法。** 默认按项目隔离，需要时明确选择全局。

```powershell
vastmind memory add "回答偏好" --content "简短中文回答" --scope global
vastmind memory add "项目约定" --content "修改 CLI 时同步更新帮助"
vastmind skill add "新增命令" --file .\skill.md
vastmind skill review <技能ID>
```

交互模式无需记参数：输入 `/memory add` 后填写名称与内容；输入 `/memory remove` 后选择条目并确认。修改、搜索、启停、恢复和导入导出都有引导。`/knowledge used` 查看本次使用的知识。

```text
稳定事实 → 保存记忆 → 新任务检索
可复用方法 → 技能草稿 → 你审核 → 按需使用
```

技能变更后需要重新审核。记忆可能过时，不能替代当前代码事实或改变工具权限。

[查看记忆与技能说明 →](docs/knowledge.md)

## 07 · RSI：改代码，也要拿出证据

```mermaid
flowchart LR
    GOAL[改进目标] --> COPY[冻结源码基线]
    COPY --> EDIT[沙箱修改 TypeScript]
    EDIT --> BUILD[编译基线与候选]
    BUILD --> EVAL[配对评测与外部判分]
    EVAL --> REVIEW[你审核 diff 和证据]
    REVIEW --> RELEASE[切换程序版本]
    RELEASE --> BACK[可回滚到上一版]
```

```powershell
vastmind rsi propose "减少重复读取文件"
vastmind rsi build <id>
vastmind rsi evaluate <id> --dry-run
vastmind rsi evaluate <id> --max-total-tokens 3000000
vastmind rsi review <id>
vastmind rsi promote <id>
vastmind rsi rollback
```

默认源码级，修改范围受控；权限、判分器、依赖和稳定启动器不允许候选修改。候选运行没有 API Key，由本机转发模型请求。完整默认评测最多 180 次模型任务，**先看 dry-run，再决定运行**。未达标或未经审核不能采用，不自动提交推送。

[查看源码级 RSI 说明 →](docs/rsi.md)

## 评测基线

模型 `deepseek-flash` · 版本 `a9e09db` · 30 道自编 TypeScript 题 · 每题 3 次

| 集合 | 通过 / 运行 | 通过率 |
|---|:---:|:---:|
| 开发集 · 18 题 | **54 / 54** | **100.0%** |
| 保留集 · 12 题 | **32 / 36** | **88.9%** |
| 合计 | **86 / 90** | **95.6%** |

该成绩属于归档版本，不是当前所有功能的最新成绩。4 次失败已保留；自编小题通过率不代表真实大型仓库成功率。

[报告、配置与已知失败 →](evals/results/README.md) · [题库与评测命令 →](evals/README.md)

## 数据留在哪里

```text
~/.vastmind/
├─ config.json       用户级配置（不存 API Key）
├─ vastmind.db       会话、消息、工具动作、命令回执、沙箱记录
├─ knowledge.db      记忆、技能、版本与审核
├─ shadow/           文件快照：diff 与撤销
├─ output/           较大的工具输出（位置可配置）
├─ evals/            评测报告与运行产物
└─ rsi/              候选源码、编译产物、证据与发布版本
```

## 开发与文档

```powershell
npm run build
npm run typecheck
npm test
```

修改源码后重新 build，退出旧进程再启动。全局命令由稳定 launcher 选择当前程序版本，`vastmind rsi ...` 保留可信管理与回滚入口。

| 文档 | 内容 |
|---|---|
| [沙箱](docs/sandbox.md) | Docker 准备、执行、恢复、应用与清理 |
| [记忆与技能](docs/knowledge.md) | 知识管理、审核、检索与作用域 |
| [源码级 RSI](docs/rsi.md) | 修改范围、配对评测、版本审核与回滚 |
| [评测题库](evals/README.md) | 固定任务、自检与报告 |
| [架构定稿](CLI%20架构定稿.md) | 历史设计；当前范围与状态以本 README 为准 |

<details>
<summary>命令输出与退出码</summary>

`vastmind run` 支持 `--output-format text|json|stream-json`。

预算参数：`--max-steps`、`--max-tokens`、`--max-minutes`、`--max-cost`（需用户配置 pricing）、`--context-window`。

`run` / `resume`：0 完成，1 出错，2 配置或用法错误，5 改动未验证，6 预算或上下文阻塞，130 中止。

`tool`：0 成功，1 出错，2 用法错误，3 拒绝，4 超时。

</details>
