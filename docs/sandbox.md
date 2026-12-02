# Docker 沙箱

独立 CLI 的可选执行模式。模型、Key、会话库和知识库留在本机；项目文件工具与命令操作 Docker 工作卷内的副本。默认 host 模式保持不变，沙箱失败不会回退本机执行。

## 准备与使用

安装并启动 Docker Desktop，使用 Linux 容器模式。首次准备镜像需要网络：

```powershell
vastmind sandbox doctor
vastmind sandbox prepare
vastmind --cwd "D:\你的项目" --sandbox docker
```

也支持单次任务：

```powershell
vastmind run "修复分页问题" --cwd "D:\你的项目" --sandbox docker
```

欢迎框和 `/status` 显示 Docker Linux、断网副本和资源限制。容器使用 `/bin/sh`，不要使用 PowerShell 命令。所有项目工具使用相对路径，根目录为 `/workspace`。

首次任务过滤并复制项目，包含当前未提交代码；后续同一交互会话的任务继续同一沙箱会话/工作卷，避免修改丢失。`/clear` 后新任务建立新副本，旧副本可用 sandbox list 查找。原 `.git` 不复制，副本初始化独立 Git 基线，不能查看原仓库完整提交历史。

## 查看、应用和撤销

```powershell
vastmind sandbox list
vastmind sandbox show <会话ID>
vastmind sandbox diff <会话ID>
vastmind sandbox apply <会话ID>
vastmind sandbox undo <会话ID>
```

apply 展示 diff 和新增/修改/删除清单，终端确认后才写原项目；`--yes` 不替代该确认。确认绑定副本指纹，原项目相关文件必须仍与输入基线一致，有冲突则拒绝应用。

输出采用长度受限的 JSON + base64 文件包，不直接解压容器 tar。检查路径、文件类型、内容哈希、大小写冲突和 Windows 不兼容名称。新增文件通过清单展示，Git diff 文本主要展示已跟踪文件。

应用保存原内容及操作状态，可 undo；应用后被手改则拒绝撤销。多文件应用不是原子事务，中断时用 `vastmind sandbox recover <id>` 将已确认的文件恢复到应用前状态。普通 diff/undo 会提示使用对应 sandbox 命令，避免误操作原项目快照。

## 依赖

Windows node_modules 不复制到 Linux。公开 npm 项目有 package-lock.json 时：

```powershell
vastmind sandbox deps <会话ID>
```

该操作单独确认后允许 bridge 网络出网，运行 npm ci --ignore-scripts；不会传递私有 registry 凭据、npmrc 或宿主环境变量。联网不是 npm 域名白名单，还可能访问局域网，审批会明确说明。后续任务命令仍断网。

本阶段不提供共享依赖缓存或自动原生模块 rebuild。需要安装脚本、私有包、其他包管理器时明确交付限制；不要为了安装依赖自动改为 host 执行。依赖保存在本任务卷，可停止后准备，再用 resume 继续任务。

## 停止、恢复与清理

```powershell
vastmind sandbox stop <会话ID>
vastmind resume <会话ID>
vastmind resume <已完成会话ID> "继续检查副本"
vastmind sandbox clean <会话ID>
```

Ctrl+C 或超时终止具体命令容器内进程，不只终止本机 Docker CLI。Docker 重启后不保证进程仍在，但工作卷和 SQLite 记录可用于恢复。恢复会核对卷标签和会话归属；丢失或清理后的卷不能恢复。恢复未确认动作时保守提示模型先查文件/产物，不盲目重放命令；目前不会自动从 Docker 日志补齐所有未知动作回执。

clean 需明确确认，只删除该任务带有标签的容器和工作卷，不执行全局 prune，不修改原项目。已结束的短期容器保留供核对，clean 时一并删除。任务执行期间不允许另一个进程同时 apply、deps 或 clean。

交互输入 `/sandbox` 可查看和执行同样的操作，实时菜单支持子命令筛选。退出整个进程后也可使用终端管理命令。

## 隔离与限额

- 固定 Node 22.19.0 基础镜像摘要，安装 Git、ripgrep、Python、make、g++；本机记录实际构建镜像 ID，已有任务不随标签更新换环境。apt 软件包未做快照锁定，不能保证跨日期重建完全相同镜像。
- 项目命令和文件 Worker 使用非 root UID 1000；仅可信卷初始化步骤以 root 调整目录所有权。
- 执行默认 network none、2 CPU、2GiB 内存与无额外 swap、256 进程、只读根目录、drop ALL capabilities、no-new-privileges、256MiB tmpfs。保留 Docker 默认 seccomp。
- 不挂载宿主目录、Docker socket、宿主设备或真实会话/知识数据库。容器不继承 API Key。记忆/技能仍由本机模型层按需使用。
- 输入排除 .git、node_modules、.vastmind、dist/build 等，以及 .env、npmrc、常见私钥文件；这不是能识别所有秘密的扫描器，不应把凭据写进普通源码。
- 输入及可导出结果最多 200MiB、5万文件，单文件最多20MiB；拒绝链接和特殊文件。单次命令输出有限额，终端控制字符被过滤。命令日志和操作摘要保存在会话库，可能包含运行结果，使用后按需要清理。
- 命令结束后检查工作卷总大小，超过1GiB停止后续正常执行；不是硬配额，运行期间仍可能短暂耗尽 Docker 存储。默认整个任务预算30分钟，恢复累计计时；单条命令仍受独立超时限制。
- Docker 不是“绝对安全”的恶意代码沙箱。第一版没有磁盘硬配额、强网络域名隔离或外部服务访问，不承诺对抗宿主内核/运行时漏洞。

## 数据与验证

会话库新增 sandboxes 和 sandbox_ops 表，记录卷、镜像、原项目、输入基线、操作容器、退出结果与应用恢复数据。API Key 不写这些记录。应用备份包含原项目受影响文件，仅限用户本机保存。

已编译并用本机真实 Docker 检查：非 root、无 Key/敏感输入、断网、只读根与内存配置、读写副本、原项目不变、应用冲突拒绝、应用和撤销、超时停止、工作卷恢复，以及完整编码循环的读→补丁→检查→继续同一副本。没有跑收费模型评测，没有验证 Windows 专属行为或严格磁盘硬限额。
