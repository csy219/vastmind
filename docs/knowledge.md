# CLI 记忆与技能

记忆保存事实和偏好，技能保存可复用的步骤。它们都是参考资料，以当前用户要求、权限和磁盘代码为准。仅用于独立 CLI，不包含 Aurora、MCP 或 RSI。

## 存储与作用域

- 会话、工具动作和恢复信息仍在 `~/.vastmind/vastmind.db`。
- 记忆、技能、版本、审核、写入操作和开关保存在 `~/.vastmind/knowledge.db`，采用 SQLite WAL 与事务。
- 默认项目级，项目身份来自真实工作区路径（Windows 忽略大小写）；`--scope global` 可跨项目使用。
- 不同路径的仓库副本、移动后的目录及 worktree 不自动共享项目条目，可导出导入迁移。全局条目始终共享。
- 不改项目指令文件，不进入项目 diff；知识保存不触发代码测试完成门。

## 开始使用

```powershell
vastmind memory add "包管理器" --content "这个项目使用 pnpm" --tags "构建,依赖"
vastmind memory add "回答偏好" --content "简短中文回答" --scope global
vastmind memory list
vastmind memory search "构建"
vastmind memory show <id>
```

添加技能先生成草稿，再由用户在终端审核完整内容：

```powershell
vastmind skill add "新增子命令" --file .\skill.md --summary "新增 CLI 子命令时使用"
vastmind skill list
vastmind skill review <id>
```

审核显示标题、正文、来源、作用域和版本，输入 y 才生效。修改后旧审核失效。模型只能提交草稿，不能自己审核。技能里的命令不会自动执行，仍经过原有工具权限。

可在每条管理命令后加 `--cwd "项目路径"`。导入导出文件路径按当前终端目录解析。

## 修改与清理

不需要记参数：在交互会话直接输入 `/memory add`、`/memory update`、`/memory remove`、`/skill review` 等并回车，按中文提问填写或选择。新增问标题和正文；修改先选择条目再输入新正文；删除先展示内容再确认；导入导出询问文件路径。空列表会说明当前项目范围及是否有已删除内容，不要求继续猜 ID。默认展示中文内容，脚本需要原始结构可加 `--json`。

模型现在也可通过 memory_manage / skill_manage 按用户要求执行可恢复删除、停用和启用，沿用专用知识写入审批；不能永久清除或自行审核。管理搜索可包含停用条目，常规任务检索仍只使用启用且已审核的知识。

条目操作支持完整 ID、唯一 ID 前缀或唯一匹配标题，例如 `/memory remove "测试代号"`。不填条目时显示用法和候选条目；交互会话可输入序号选择，回车取消。匹配多个条目时必须选择，不自动猜测。输入参数时菜单下方显示对应的参数用法。斜杠命令不是自然语言解析器；可以先 `/memory search "蓝鲸731"` 查到标题，再删除，或不加斜杠直接向模型描述需求。

```powershell
vastmind memory update <id> --file .\memory.md --revision 1
vastmind skill update <id> --file .\skill.md --revision 2
vastmind skill review <id>
vastmind memory history <id>
vastmind memory disable <id>
vastmind memory enable <id>
vastmind memory remove <id>
vastmind memory restore <id>
vastmind memory purge <id>
```

`skill` 也支持 history、disable、enable、remove、restore、purge。更新需提供 show 中当前的 revision，避免同时运行的会话相互覆盖。更新可以修改正文、summary、tags、expiresAt；不能改变标题和作用域，需改变时另建条目。

remove 标记删除，restore 恢复后需手动启用记忆或重新审核技能。purge 要先 remove，并在终端确认，永久移除知识正文和版本记录。操作元数据只保留 ID、时间、动作等；不清除旧会话中已经读取的内容，也不删除导出文件。SQLite 删除不是磁盘取证意义的安全擦除。

## 导出与导入

```powershell
vastmind memory export <id> --out .\memory.md
vastmind memory import .\memory.md
vastmind memory enable <导入后ID>
vastmind skill export <id> --out .\skill.md
vastmind skill import .\skill.md
vastmind skill review <导入后ID>
```

导出不覆盖已有文件。格式为版本化 JSON 元数据块加 Markdown 正文；导入不执行内容、不信任原审核状态。记忆导入后停用，技能导入后为草稿。导入可加 `--scope project`，同名冲突会提示已有 ID，不静默覆盖。

## 每个任务如何使用

每次任务重新按本次需求检索项目和全局知识，不额外调用模型。中文使用相邻字片段、英文使用词匹配，标题和标签权重高于正文。只加载未过期的 active 记忆、审核与版本一致的 active 技能。

自动上下文最多选择 8 条记忆（约 2000 tokens）与 5 个技能简介（约 800 tokens），合计预算不超过上下文窗口的 5%。大条目显示摘要或 ID，模型可以分段读取。技能全文按需读取，不在开工时全部加载。没有命中就不注入。

模型可调用 memory_search、memory_read、memory_save、skill_search、skill_read、skill_propose。默认代码编辑权限 acceptEdits 不放行知识写入。交互保存显示完整参数；计划模式不提供知识写入工具。

非交互 `--yes` 不授权长期知识写入，可按需要显式放行：

```powershell
vastmind run "记住这个项目用 pnpm" --allow memory_save
vastmind run "整理新增命令的方法为技能草稿" --allow skill_propose
```

授权保存不等于审核技能，技能审核始终由用户操作。已知密钥值和常见凭据格式会被拒绝保存；规则匹配不能识别所有秘密，不应提供敏感内容作为知识。

## 交互命令与开关

不记得命令时，在真实终端输入 `/` 会立即显示命令菜单，无需回车或 Tab。继续输入字母实时筛选，↑↓ 选择，Tab 补全；Enter 在输入尚未完整时先确认选项，再按 Enter 执行，Esc 收起菜单。菜单原地更新，不作为对话输出。也支持子命令和参数名补全，例如 `/mem`、`/skill re`、`/mode pl`。普通任务文字、条目 ID 与文件路径不会被命令补全替换。输入 `/` 或 `?` 后回车仍可查看文字指南。

`/help memory`、`/help skill` 显示操作说明和例子；直接输入 `/memory` 或 `/skill` 也显示对应指南。使用指南在本地处理，不请求模型、不消耗模型 tokens。Tab 适用于真实终端中的任务输入，不介入审批输入。

```text
/memory list
/memory add "项目约定" --content "这个项目使用 pnpm"
/skill list
/skill review <id>
/knowledge used
/knowledge off
/knowledge on
```

`/memory` 与 `/skill` 复用终端命令，可带引号包住空格或 Windows 路径。`/knowledge used` 显示本次自动选择、目录列出或模型读取的 ID、版本、标题及原因；目录列出不表示全文被读取。完整使用记录也写入会话事件。

`/knowledge off` 只影响当前交互会话；下面的命令保存当前项目默认开关：

```powershell
vastmind knowledge off
vastmind knowledge status
vastmind knowledge on
vastmind run "修复问题" --no-knowledge
```

关闭后不再加载知识或暴露模型知识工具，但历史对话已包含的知识不会消失，需要隔离时关闭后 `/clear`。项目持久化开关为 off 时，先用 `vastmind knowledge on` 恢复；会话 on 不覆盖持久化 off。

## 中断恢复与降级

模型知识写入在同一 SQLite 事务中保存版本和操作 ID，操作 ID 由会话 ID、工具调用 ID 组成。如果写入完成而会话回执未保存，resume 查询知识操作记录补齐结果；重复提交同一调用不会创建第二条。条目后来被删除也不会重新创建。

恢复时重新检索当前可用知识，并明确提示历史知识可能已修改、停用或删除。v1 不固定使用中断时的旧知识快照；历史正文仍留在会话中，需要时重新查询当前版本。这是相对于原计划“优先固定旧版本”的实现取舍。

数据库不可用或检索失败时警告并退回普通编码流程，不静默重建损坏数据库。评测 exactCwd 模式关闭知识工具和知识提示，保留原有评测隔离。

## 本次验证范围

已编译，并通过 7 项新功能局部检查：项目隔离与全局共享、中文检索、当前版本审核与冲突、写入幂等和删除、权限、Markdown 往返、任务接入与开关、写入成功后丢失回执的恢复。未重跑完整测试或真实模型评测。文字匹配可能漏掉同义表达，记忆不保证永远正确，模型是否主动保存或使用知识取决于任务和模型行为。
