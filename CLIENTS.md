# CML 3.0 · 独立客户端与安装指南

三个入口都使用同一台 Windows 主机的课程和学习进度。Windows 可直接在本机学习；从 Android 或 iPad 访问时，电脑需要开机、保持联网且不休眠，独立应用通过内置 Tailscale 节点加入相同的私人网络。安装应用不会把主库复制到移动设备。未连接时无法读写主库或调用电脑上的老师。

## 先选 Windows 主机

- 第一次用：下载 [Windows 快速版](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-Windows-Starter-3.0.0.zip)，安装 Node.js 24 或更新版本，解压后双击 `Start-CML.cmd`。详见[快速开始](START-HERE.md)。
- 想用加密备份、登录启动或 WebView2 独立窗口：先[从源码完整安装](README.md#安装或重建)，再按下面的说明添加窗口。
- 只打算在浏览器学习，可以跳过下一节。Windows 主机和移动端是 3.0.0，独立窗口仍为 2.1.0，不要用窗口版本判断主机是否已更新。

## Windows 独立窗口（可选）

- 安装客户端后，桌面和开始菜单里的「碳基小模型训练台」打开独立 CML 窗口。第二次打开会回到已有窗口。窗口关闭不代表主机服务退出，手机仍能连接。若服务尚未启动，桌面应用会尝试静默启动原有主机。
- 桌面客户端使用当前用户独立的 WebView2 资料目录，不嵌入浏览器账号或模型凭据。主窗口只加载配置的本机回环地址；站外网页需要用户确认，使用系统浏览器打开。下载资料时选择保存位置。可随时回到原有本机网址。
- 已经安装 CML 主机的 Windows x64 电脑需有 .NET Framework 4.8 和 Microsoft Edge WebView2 Evergreen。程序包内含 WebView2 SDK 的版权和许可说明，运行时由操作系统单独提供。需要先安装完整的 CML 主机服务。离线模型只在对应的解析和检索功能中使用。
- 在仓库根目录用 PowerShell 7 运行 `./clients/windows/Build.ps1`，再运行 `./clients/windows/Install.ps1`。只更新用户级应用以及两处 CML 快捷方式，不改其他快捷方式或登录启动项。微软 SDK 下载后核对固定文件摘要及三个组件的签名。
- 当前用户安装位置：`%LOCALAPPDATA%/Programs/CarbonModelLab/CML.exe`。桌面配置、WebView2 缓存和本机签名身份互相独立。请勿将这些目录复制到源码仓库。
- 撤回桌面入口：关闭应用后运行 `./clients/windows/Install.ps1 -Restore -CheckOnly` 核对，确认后去掉 `-CheckOnly`，恢复原来的两处浏览器快捷方式。原件保存在本机受忽略的 .runtime/releases/desktop-original。正式学习数据和后台不受影响。

## 先准备电脑

电脑先安装 [Tailscale](https://tailscale.com/download) 和 PowerShell 7，登录自己的私网。打开「设置 → 手机连接」，按提示启用私人 HTTPS 入口，记下**私人 HTTPS 地址**，包括末尾的端口号。从 [GitHub Release](https://github.com/HUBJG-j/carbon-study/releases/tag/v3.0.0) 下载对应安装包，传到手机或平板。若主机的安装页没有 APK 或 IPA，直接从 Release 下载即可。不要把手机上的地址填成本机回环地址。浏览器访问安装页也要能进私网；如果系统 VPN 已有其他用途，直接在电脑上取包即可。

## Android 8.0 及以上

1. 选 [CML-Android.apk](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-Android.apk)，支持 64 位 ARM 和 x86_64。更新 Android System WebView。已安装旧版时选择覆盖安装，勿先卸载。校验签名不一致就停止，保留旧版。
2. 打开训练台，粘贴电脑的私人地址并核对，点「连接训练台」。原版已保存地址的，首次升级可直接进入授权步骤。应用仅申请网络和网络状态权限。拍照由系统相机完成，资料上传由本人选择。
3. 点「登录 Tailscale」，在官方页面授权该应用加入你电脑所在的网络。回到 CML，若出现配对页，在电脑生成 8 位码并在 5 分钟内输入。已有有效配对可沿用。安装完成可关闭本次使用的未知来源安装权限。

## iPad 安装和续签

使用 [CML-iPad.ipa](https://github.com/HUBJG-j/carbon-study/releases/download/v3.0.0/CML-iPad.ipa)，不要解压。适用于 iPadOS 18.1 及以上版本，需要用自己的账号在本地重签。Windows 用户可以按下面的步骤操作，无需自备 Mac。

1. Windows 按 [AltStore 官方指南](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows) 准备 [iTunes](https://apps.microsoft.com/detail/9pb2mz1zmb1s) 和 Windows 版 AltServer。只从官方渠道取得软件，安装前核对来源。按学校或电脑的安全策略决定是否安装第三方工具。
2. USB 连接并解锁 iPad，确认「信任此电脑」。打开 iTunes，按需开启 Wi-Fi 同步。启动 AltServer，从系统托盘点「Install AltStore」，选择自己的 iPad。Apple 账号和二次验证由本人在设备上完成，不要把密码发给任何助手。
3. 按系统提示，在「设置 → 通用 → VPN 与设备管理」核对并信任本人的开发者身份。若提示需要开发者模式，在「设置 → 隐私与安全性 → 开发者模式」本人确认并重启。在 iPad 上打开 AltStore Classic。
4. 将 IPA 保存到 iPad 的「文件」。保持与 AltServer 同一 Wi-Fi 或 USB 连接，在 AltStore 的 My Apps 点击 ＋，选取 IPA 等待签名和安装。安装成功后直接点主屏幕上的 CML 图标，不是从 Swift Playground 运行。
5. 在 CML 输入电脑地址，首轮在 Tailscale 官方页面授权，回到应用完成电脑配对。首次拍照时允许相机访问。授权被拒可先用相册，并在系统设置中调整。
6. **免费个人签名通常 7 天到期。** 让电脑上的 AltServer 运行，与 iPad 同一 Wi-Fi 或保持 USB 连接，到期前到 My Apps 点 Refresh All，确认有效期已更新。后台刷新不保证成功。参见 [AltServer 连接](https://faq.altstore.io/altstore-classic/altserver) 和 [刷新说明](https://faq.altstore.io/altstore-classic/your-altstore)。

若暂时不安装 IPA，可用 Safari 打开私人首页，再「共享 → 添加到主屏幕」。这个备用入口仍需浏览器能访问私网，不能使用独立应用内置的网络。

## 日常使用与故障排查

- 如果有其他 VPN，可保持开启测试。应用不申请系统 VPN，网页、图片和下载都应走同一台电脑的私人 HTTPS 入口。实际外层路由受代理与网络规则影响。Tailscale 可以先经加密中转再切到点对点，不能以直连字样判定代理消耗为零。
- 提示未发现电脑时，先检查电脑是否休眠、是否在同一 Tailscale 私网，再核对地址和端口。私网登录与训练台配对互不替代。检查是否需要管理员批准新设备。不要忽略证书错误。
- 如果断网发生在上传中，保留当前窗口并重试该页。若提交后没收到批改，先到「教学回执」核对原任务；不要直接再次发送。对提示页码不一致的作答，用「核对并重交」检查原图和页序。
- 不再使用某台设备时，撤销训练台中的设备授权，并在 Tailscale 里移除对应的应用节点。不要删除电脑主库。卸载应用会失去本机未同步内容。

## 构建与发布

- 安卓：准备 JDK 和 Go 1.27.5。用 Android SDK 安装 Platform 35 和 Build Tools 35.0.0，另需 NDK r30。设置 `JAVA_HOME`、`ANDROID_HOME` 与 `ANDROID_NDK_HOME`。运行 `./clients/android/Build.ps1 -CheckOnly` 验证；首次签名才使用 `-InitializeSigningKey`，后续保持原身份。用 `-StageRelease` 在隔离目录生成签名 APK，核验后再发布。构建依赖按摘要核对。签名目录由当前 Windows 用户保护，请独立保管。自行构建的 APK 与下载版签名不同，不能直接覆盖。
- iPad：使用标准 macOS 构建机和 Xcode 执行 `bash clients/apple/Build.sh`。仓库工作流保留“仅私密仓库的 main 分支可手动构建”限制，在公开仓库会跳过。不需要将 Apple 私钥、账号或学习数据上传到 GitHub。IPA 里的临时签名不是个人设备安装授权。云端编译受账户包含额度与预算限制。下载 IPA 和对应 SHA-256，核对后再交给用户在本地签名。
- 主机启动时从本机运行目录的 apps/android 载入 CML-Android.apk 与 release.json，从 apps/apple 载入 CML-iPad.ipa 与 CML-iPad.ipa.sha256。路径或指纹不符时不提供下载。安装文件不含学习库、私人地址和登录凭据。
- 私网内核：`node scripts/check-mobile.mjs` 验证本地端口和 TLS 转发边界。可在 clients/netcore 运行 `go test -mod=mod -tags cmltest,cmlmesh -run TestTwoPrivateNodes .`，以隔离的控制服务和两台临时节点验证真实用户态数据传输，勿把测试依赖写入正式模块清单。

## 复验

- `node scripts/verify.mjs --full` 核对安装页以及配对和撤销流程，还会在平板尺寸下复验课堂与原有业务。默认使用本机 Edge；设置 CML_WEBKIT=1 且已安装匹配的 Playwright WebKit 后，可在 WebKit 下重跑平板流程。
- 已有两个客户端 SDK、安卓构建工具和本机 CML.exe 时，设置 CML_CHECK_CLIENTS=1 再运行完整复验，同时检查 Android 资源与字节码。在 Windows 上编译并启动隐藏的 WebView2 窗口，另核对 Apple 工程文件清单。校验模式不会生成签名或读取签名口令。
- 安卓实机和模拟器分别验证。私人 HTTPS 入口、Windows 安装及恢复需另验。不把模拟器当成用户手机，不把独立客户端当成离线主库。
