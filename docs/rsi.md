# 源码级 RSI

RSI 默认实际修改 VastMind 的 TypeScript 源码：冻结基线 → Docker 副本修改 → 编译基线和候选 → 分别运行自己的编码循环 → 外部判分 → 人工审核 diff 与证据 → 切换程序版本 → 可回滚。不是只改提示，也不是无限自动迭代。

## 使用

```powershell
vastmind rsi propose "减少重复读取，提高长任务效率"
vastmind rsi build <id>
vastmind rsi evaluate <id> --dry-run
vastmind rsi evaluate <id> --max-total-tokens 3000000
vastmind rsi review <id>
vastmind rsi promote <id>
vastmind rsi status
vastmind rsi rollback
```

交互 /rsi 支持同样操作，不填 ID 可选择任务。propose 默认只建立目标和源码快照，不调用模型。build 调用模型修改独立副本，并确认联网安装锁定公开依赖，然后断网编译；原程序不改。可通过 build <id> --source-dir "源码目录" 导入人工修改候选，不调用修改模型。

修改阶段最多30步、200k tokens、15分钟，模型只能读搜写补丁，不能运行命令。控制器随后核对全部文件改动、安装依赖并编译。编译失败保留原因与副本，不允许采用，可重新 build 返修。

## 修改范围

允许 src/context/（不含 instructions.ts）、src/tools/read.ts、search.ts、patch.ts、write.ts、todo.ts，以及 src/core/loop.ts、readTracker.ts。可以实际改变编码循环、上下文和文件工具。

其余路径受保护：权限、凭据、RSI、沙箱控制、CLI 启动器、依赖、数据库、题库与判分器。不把题库或个人知识放入源码候选副本。导出文件逐项核对，不依靠模型承诺。

## 运行与评分

基线与候选用各自编译结果运行 Agent。容器断网、非 root、2CPU/2GiB；无 API Key。本机通过 stdin/stdout 桥转发模型请求并按实际 API usage 计量，限制轮次、预算和超时。

最终文件有界导出，由候选外部的可信判分器核对，隐藏测试在另一容器执行。候选自己打印 pass 不算成绩。容器不是对抗性虚拟机；候选可看到当次任务和自身代码，不能宣称绝对隔离。

依赖安装单独联网，忽略安装脚本，不传私有凭据。执行阶段断网，依赖没有共享缓存时可能重复安装。

## 采用门槛

默认30题 × 每题3次 × 基线/候选 = 180次模型任务。先 dry-run；开发集未达标不运行保留集。保留集详情不提供给修改模型，不能根据保留集反复调候选。

- 逐题通过次数不得回退，假完成次数不增加；证据必须完整。
- quality 模式默认至少提升10个百分点；满分基线需先扩充开发集或改用效率模式。
- efficiency 模式默认主指标按题平均改善10%，次指标恶化不超过10%；指标可选 tokens/time，缺 usage 不晋升。
- 源码、编译产物、镜像、题库、模型环境和规则均绑定哈希，变化导致证据失效。
- 工程门槛不等于统计保证；小题库通过不代表真实仓库普遍进步。

## 审核、启动与回滚

review 展示完整 diff 和结果；promote 再核对批准绑定的证据并确认。发布到独立 code-releases 目录，不覆盖开发源码，不自动提交推送。

稳定入口是 dist/cli/launcher.js。它按 code-active.json 启动已审核的编译版本，核对产物、Node 主版本和依赖锁文件。依赖版本不可修改，release 使用本机平台的 node_modules 链接，避免把 Linux 原生模块复制到 Windows。

vastmind rsi 命令始终走保留的控制器，即使候选无法启动也能 rollback。切换和回滚在重启 CLI 后生效，不动用户项目、知识或会话。Linux 编译和评测不证明 Windows 专属行为正常。跨候选同时 promote 的完整协调仍需后续完善。

旧提示模式仅通过 --prompt-only 使用，不替代源码级 RSI。

## 存储与恢复

~/.vastmind/rsi/rsi.db 存候选、状态、证据和审核。candidates/<id>/baseline 与 candidate 保存源码和 dist；changes.patch 保存差异；source-sandbox.db 保存工作卷记录；dev/heldout 保存评测。code-releases 保存发布版本，code-active.json 原子保存当前及上一版指针。

rsi stop <id> 或 Ctrl+C 停止，rsi resume <id> 继续评测并跳过已保存结果。中断且未确认的运行可能重跑，已发生而未回传的 API 消耗不能保证不重复。源码修改中断保留副本，重新 build 从磁盘现状继续；不恢复模型内部思考。discard 只标记放弃，不清空报告或全局 Docker 资源。

## 验证范围

编译与规则检查通过；真实 Docker 检查覆盖源码修改、基线/候选编译、候选自己的循环、无凭据模型桥接和外部判分。使用假模型，不产生 API 费用。未运行完整收费配对评测，未采用到用户日常运行版本，不能宣称候选已提升真实能力。
