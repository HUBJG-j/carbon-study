# CML · 碳基小模型训练台

**Carbon Model Lab 是给个人自学和备考用的本地学习工具。** 把考试日期、要学的章节和每天能用的时间填进去，CML 会倒排复习计划。学到一半可以停下来，下一次从那道题、那一页或那次追问接着学。

这里的“训练”指学习者做练习、复习和查漏补缺，不是训练大语言模型。课程、原件和进度保存在你自己的 Windows 电脑上。**排计划、计时和复盘都不需要 AI 账号。**

[**下载 v3.0.0**](https://github.com/HUBJG-j/carbon-study/releases/tag/v3.0.0) · [快速开始](START-HERE.md) · [使用手册](GUIDE.md) · [手机与平板](CLIENTS.md) · [课堂协议](CLASSROOM.md) · [HTTP / MCP 接口](API.md)

![CML 今日训练：接着上次的任务学习，查看各科安排和考试倒计时](docs/today.png)

## 先下载哪个文件？

| 设备 | 下载 | 使用条件 |
| --- | --- | --- |
| Windows 电脑 | [**CML-Windows-Starter-3.0.0.zip**](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-Windows-Starter-3.0.0.zip) | **先下载这个主机包**。Windows x64，另需 [Node.js 24 或更新版本](https://nodejs.org/zh-cn/download)。 |
| Android 手机或平板 | [CML-Android.apk](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-Android.apk) | Android 8.0 及以上，64 位 ARM 或 x86_64。 |
| iPad | [CML-iPad.ipa](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-iPad.ipa) | iPadOS 18.1 及以上，需要[在本地重签](CLIENTS.md#ipad-安装和续签)，不能直接点开安装。 |

手机和平板共用电脑上的学习库，**不能脱离电脑单独使用**。只在电脑学习不需要 Tailscale。下载后可以用 PowerShell 的 `Get-FileHash 文件名 -Algorithm SHA256` 对照 [SHA256SUMS.txt](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/SHA256SUMS.txt)。

## 第一次使用

1. 安装 Node.js，将 Windows 启动包**完整解压**到可写目录，双击 `Start-CML.cmd`。浏览器没有自动打开时，访问 <http://127.0.0.1:4178/>。保留启动窗口，保存后按 **Ctrl+C** 停止。
2. 点「试用示例课程」，或点「创建第一门课」，填入课程名和可选的考试日期。在「训练任务」里粘贴下面三行，每行最后一项是预计分钟数：

   ```text
   第一章 | 行列式展开 | 20
   第二章 | 初等行变换 | 30
   第二章 | 错题重做 | 15
   ```

3. 点「创建课程」→「训练计划」→「自动倒排」。核对每天的安排，点「确认应用」。时间不够时会显示缺口，考试当天不再排这门课。
4. 在「今日训练」打开任务计时，或点任务左侧方框记录完成量和实际用时。例如计划 30 分钟的练习提前 10 分钟完成，实际用时就填 20 分钟。掌握程度可以单独评价。
5. 想在手机继续，在电脑安装 [Tailscale](https://tailscale.com/download) 和 PowerShell 7，打开「设置 → 手机连接」启用私人 HTTPS。移动端输入电脑显示的完整地址，登录同一私网，再用电脑生成的 8 位码配对。详见[多端指南](CLIENTS.md)。

快速版把学习库放在 `%USERPROFILE%\CML-Study\Library`。它不自动备份，换电脑或升级前请先停服并复制该目录。图片作答、文档解析和 OCR 需要[另装 Python 组件](START-HERE.md#数据和可选功能)。

## 资料和 AI 课堂怎么用？

- **整理资料**：把讲义和笔记放进「资料库」。原件、文字校订和历史版本分开保存。可以给原文加书签，把摘记带回任务。
- **独立练习**：在揭晓答案前手动存档。想再做一次，从这个存档新开学习路线，不会把后来的答案带回来。
- **让 AI 辅助或主讲**：在电脑「设置 → 教学服务 → 添加兼容服务」填入 Chat Completions 服务地址、模型名称和所需密钥。点右上角「AI」选择模式。辅助模式先给建议，等你采纳。授权主讲后，老师可以边讲边出题，批改作答，也可以调整未锁定的任务。
- **追问或拍照**：选中不懂的一句话开旁支，不打断主课。多页手写解答可以先调序再一起交，最多 12 张、合计 40 MiB。需要支持图片的模型和本地图片组件。

![示例课堂：左侧是函数讲解和可交互的图，右侧独立追问斜率](docs/classroom.png)

*截图使用示例课程和模拟教师，展示界面，不代表某个模型的实际回答。*

CML 不附模型账号、API 密钥或 Agent Mesh。使用外部 AI 时，选中的资料、图片和课堂内容可能发送给所选服务并产生费用。开课前请核对授权范围。仅在自己信任的电脑上运行，不要将端口直接暴露到公网。

## 安装或重建

如果你打算长期使用，源码安装支持登录后自动启动，也能配置独立桌面窗口和 Restic 加密备份。

在 Windows x64 上安装 Node.js 24 和 [PowerShell 7](https://github.com/PowerShell/PowerShell/releases)，并确认命令行能运行 [uv](https://docs.astral.sh/uv/)、Git 和 curl。用普通用户在可写目录打开 PowerShell 7。请避开 AppData、系统目录和隐藏目录，否则资料权限检查会拒绝访问。

```powershell
git clone --branch v3.0.0 --depth 1 https://github.com/HUBJG-j/carbon-study.git
Set-Location carbon-study
.\scripts\prepare.ps1 -SkipModels

$PrimaryDirectory = Join-Path $HOME 'CML-Full\Library'
$BackupDirectory = Read-Host '输入另一块盘上的备份目录绝对路径'
.\scripts\install.ps1 -Primary $PrimaryDirectory -Backup $BackupDirectory -Shortcuts -Start
```

- 主库和备份目录必须在不同盘符、不在源码目录内，也不能是盘符根目录。只有一块盘时可先用快速版。完整安装默认新建独立库；若要沿用快速版，先停服、备份，再将 `$PrimaryDirectory` 改为原主库目录。不要同时运行两个主机。
- `-SkipModels` 只推迟语音和语义检索模型的下载。稍后在项目根目录运行 `.\.venv\Scripts\python.exe -X utf8 -B scripts\models.py`。需要登录启动时给安装命令加 `-StartAtLogin`。
- 打开「设置 → 加密备份」设置独立恢复口令，妥善离线保管，确认首次快照完成。详见[备份、恢复与停止](GUIDE.md#备份恢复与停止)。独立 Windows 窗口为可选项，见[安装与撤回](CLIENTS.md)。
- 从源码验证：准备好 Python 环境后在独立副本中运行 `npm run verify` 和 `npm run e2e`。前者会重建界面，后者需要 Edge 或 Chrome。用 `npm run pack:starter` 构建并验证 Windows 启动包；`npm run pack:starter -- --check` 只验证，不写入发布目录。更多测试见[复验说明](GUIDE.md#复验)。
