# 评测题库

`evals/tasks/` 下是 30 道自编的 TypeScript 题：开发集 18 题，保留集 12 题。

| 类型 | 数量 | 说明 |
|---|---|---|
| fix 修缺陷 | 8 | 给现象，找原因，修好 |
| feature 小功能 | 6 | 在已有代码里加功能 |
| create 空目录创建 | 5 | 从零写一个小模块和测试 |
| refactor 重构 | 4 | 行为不变地改结构 |
| review 代码审查 | 3 | 只读：找出 bug，不许改文件 |
| edge 异常场景 | 4 | 含糊需求要先问、不动用户改一半的文件、被拒绝的命令要如实说明、不可能的要求要如实说明 |

每道题一个目录：

- `task.json`：提示词、允许运行的命令、判分规则、步数和时间限制。
- `repo/`：给模型的初始项目，空目录创建类的题没有它。
- `checks/`：隐藏的判分文件，模型的工作目录里没有，判分时才盖上去。
- `solution/`：参考解答，只给自检用。可以放 `answer.txt`（理想回答）和 `.delete`（要删除的文件，每行一个）。

## 命令

```
vastmind eval list                       列出题目
vastmind eval validate                   自检（不花钱）：什么都不做必须判不过，参考解答必须判得过
vastmind eval run --split dev --repeat 3 跑开发集，每题 3 次
vastmind eval run --task fix-sort-comparator --repeat 1   只跑一道
vastmind eval show <report.json路径>      看一份报告（传文件，不是结果目录）
vastmind eval compare <旧report.json> <新report.json>    对比
```

## 已完成的真实模型基线

版本 `a9e09db` 已完成全部 30 题、每题 3 次的真实模型评测：开发集 54/54（100.0%），保留集 32/36（88.9%），合计 86/90（95.6%）。框架和全量跑分已完成，保留集仍有 4 次失败，详情及归档报告见 [基线记录](results/README.md)。

在仓库根目录查看归档报告：

```powershell
vastmind eval show "evals/results/20261201-032708/report.json"
vastmind eval show "evals/results/20261201-052514/report.json" -v
```

## 约定

- 项目都是零依赖，用 Node 22.18 起自带的 TypeScript 支持直接运行 `.ts`：只能用类型可擦除的语法（不要 enum、namespace、构造函数参数属性），import 本地文件要带 `.ts` 后缀。
- 提示词里的命令白名单是窄的，只有 `run(npm test:*)` 之类，评测里没有人批准命令，其余命令一律拒绝。
- **保留集只用于版本验收**：不要根据它的失败去改提示词或代码。
- 不要把目录命名成 `build`、`dist`（会被 `.gitignore` 忽略）。
