# CML 3.0.0 · Windows 快速开始

CML 根据考试日期帮你安排复习。每次学完记下实际用时，下次可以接着做题。无需注册账号，AI 也可以不用。

1. Windows x64 安装 [Node.js 24](https://nodejs.org/zh-cn/download) 或更新版本。已安装的用户可用 `node -v` 检查。
2. 把整个 ZIP 解压到自己有写入权限的普通文件夹，不要在压缩包内运行。双击 **Start-CML.cmd**。已含网页和服务端依赖，不用再跑 npm，也不会安装后台服务。
3. 浏览器没有自动打开时，访问 <http://127.0.0.1:4178/>。使用期间保留启动窗口，保存后按 **Ctrl+C** 停止。再次双击即可继续。如果提示端口占用，先确认是不是已经打开了训练台。

## 试着排一次复习

点「创建第一门课」，课程名填“线性代数”，考试日期选下周，把下面三行粘进「训练任务」：

```text
第一章 | 行列式展开 | 20
第二章 | 初等行变换 | 30
第二章 | 错题重做 | 15
```

点击「创建课程」→「训练计划」→「自动倒排」，看过时间分配后点「确认应用」。回到「今日训练」，点任务左侧方框，分别记录完成量和实际用时。

## 数据和可选功能

- 在文件资源管理器地址栏输入 `%USERPROFILE%\CML-Study`。课程和原件在 `Library`，本机受保护的配置在 `Local`。更换启动包不会自动删除它们。**不含自动备份**，请停服后另存整个 `Library`。不要分享使用过的程序目录、个人数据目录或截图里的私人地址。
- 基础自学只需 Node.js。AI 老师需要自行配置兼容的模型服务；发送内容会交给所选服务。模型服务和桌面助手需自行准备，包内没有账号或密钥。只在信任的个人电脑上运行，不要把端口直接开放到公网。
- 图片作答、PDF 解析和 OCR 需要 Python 组件。安装 [uv](https://docs.astral.sh/uv/) 后，关闭训练台，在解压目录打开 PowerShell，按需执行以下命令，然后重新启动。离线语音和语义检索还需运行最后一条模型下载命令。

```powershell
uv venv .venv --python 3.13
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
# 可选：语音和语义检索模型
.\.venv\Scripts\python.exe -X utf8 -B scripts\models.py
```

- 手机和平板是这台电脑的客户端，不是离线主库。电脑安装 PowerShell 7 和 Tailscale 后，在「设置 → 手机连接」启用私人 HTTPS。到 [Release](https://github.com/HUBJG-j/carbon-study/releases/tag/v3.0.0) 下载 APK 或 IPA，再按[配对指南](https://github.com/HUBJG-j/carbon-study/blob/v3.0.0/CLIENTS.md)连接。iPad 需要本地重签。
- 需要加密增量备份、登录启动或独立桌面窗口，请改用[完整安装说明](https://github.com/HUBJG-j/carbon-study/blob/v3.0.0/README.md#安装或重建)。先停止快速版并备份，不能让两个服务同时打开同一学习库。完整安装需重新配置本机密钥与授权。
