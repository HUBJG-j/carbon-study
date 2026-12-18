# 碳基小模型训练台 · CML 3.0.0

- 单人 React + Fastify + Node SQLite。主机和移动端 3.0.0，Windows WebView2 外壳仍为 2.1.0。主库与加密备份盘保留本机配置。公开仓库仅收源码、使用文档和示例界面，不收课程数据、本机配置、密钥和签名私钥。
- 公开版入口为 README.md。Windows 快速包依赖 Node.js 24+，从 START-HERE.md 入门；完整主机另走 prepare/install。使用 npm run pack:starter 构建 ZIP 并验证解压启动、建课与重启。
- Android APK 和 iPad IPA 使用同一套 Go 用户态 Tailscale 内核，仅代理所选电脑的私人 HTTPS，保留 TLS 校验与设备配对。不创建系统 VPN，不启用 Funnel。安装与恢复见 `CLIENTS.md`。
- iPad 包需本地重签。云端构建保留私密仓库、主分支、手动触发限制，本公开仓库不会执行该构建。不得上传 Apple 登录或学习库。
- 主课和旁支都能拍照。AI 辅助与随堂题也可附图，资料库可拍照导入。课堂最多 12 张 / 40 MiB，保留顺序，按一次作答统一批改。资料库保留文件原件并支持 HEIC。旧单图记录可读。
- Agent Mesh 需具备课堂多图接口。Codex 直附 PNG，DSH 与 Antigravity 通过原端看图工具，兼容服务使用多图消息。临时副本白边上的数字用于逐页核对，未收到完整回执不记分。见 `CLASSROOM.md`。
- Codex 和 DSH 已分别用三张不同图片实测一次性批改。兼容服务在本地测试端核对 HTTP 内容。Antigravity 受原端服务状态限制，未实际验收，不自动重派或换号。
- 安卓模拟器核对覆盖安装与官方授权入口；隔离相机测试调用系统相机并回传 JPEG。WebKit 验证平板视口。均不等于用户真机上的安装、实拍与 VPN 共存验收。
- 主讲能排程和纠正完成量，不虚增用时。保留原有锁定与计时约束。辅助与外部 manage_training 仍交草案，十二项工具见 `API.md`。
- 课外目录和公开网页按批确认。主课与多层追问分开，旧节点不回流新答案。课程归档暂停排程，删除先移入回收站。备份校验照片与课堂产物，清除额外授权。
- 本地回归：`node scripts/verify.mjs --full`。设置 CML_WEBKIT 和 CML_CHECK_CLIENTS 为 1 可加验 WebKit 与原生构建。真实教学、Restic 隔离恢复需显式启用。
- 仅在更新已安装主机时核对业务空闲、数据指纹和备份状态。发布已验安装包后执行 `node scripts/deploy.mjs --check` 和 `--promote`，保留旧源码与静态资源。用户资料不得随程序回退覆盖。
