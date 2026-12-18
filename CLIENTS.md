# CML · 独立客户端

三个入口都使用同一台 Windows 主机的课程和学习进度。Windows 可直接在本机学习；从 Android 或 iPad 访问时，电脑需要开机、保持联网且不休眠，移动设备需要加入同一 Tailscale 私人网络。安装应用不会把主库复制到移动设备。未连接时无法读写主库或调用电脑上的老师。

## Windows

- 安装客户端后，桌面和开始菜单里的「碳基小模型训练台」打开独立 CML 窗口。第二次打开会回到已有窗口。窗口关闭不代表主机服务退出，手机仍能连接。若服务尚未启动，桌面应用会尝试静默启动原有主机。
- 桌面客户端使用当前用户独立的 WebView2 资料目录，不嵌入浏览器账号或模型凭据。主窗口只加载配置的本机回环地址；站外网页需要用户确认，使用系统浏览器打开。下载资料时选择保存位置。可随时回到原有本机网址。
- 已经安装 CML 主机的 Windows x64 电脑需有 .NET Framework 4.8 和 Microsoft Edge WebView2 Evergreen。程序包内含 WebView2 SDK 的版权和许可说明，运行时由操作系统单独提供。需要先安装 CML 主机服务，并配置本地解析模型。
- 在仓库根目录用 PowerShell 7 运行 `./clients/windows/Build.ps1`，再运行 `./clients/windows/Install.ps1`。只更新用户级应用以及两处 CML 快捷方式，不改其他快捷方式或登录启动项。微软 SDK 下载后核对固定文件摘要及三个组件的签名。
- 当前用户安装位置：`%LOCALAPPDATA%/Programs/CarbonModelLab/CML.exe`。桌面配置、WebView2 缓存和本机签名身份互相独立。请勿将这些目录复制到源码仓库。
- 撤回桌面入口：关闭应用后运行 `./clients/windows/Install.ps1 -Restore -CheckOnly` 核对，确认后去掉 `-CheckOnly`，恢复原来的两处浏览器快捷方式。原件保存在本机受忽略的 .runtime/releases/desktop-original。正式学习数据和后台不受影响。

## Android 8.0 及以上

1. 开启 Tailscale。电脑端进入「设置 → 手机连接」，用手机扫描下方「安装手机与平板应用」二维码。也可在训练台私人根网址后添加 `/install`。网页上的「核对安装包与签名」显示两个 SHA-256。
2. 下载「安卓版」。系统若询问，请只允许你用于本次下载的浏览器或文件管理器安装这个来源，装完可关闭该权限。请保留系统的安全检查。
3. 返回刚才的安装页，点击「用安卓版打开」。应用会显示电脑地址，核对无误后点击「连接训练台」。如果浏览器不支持唤起，直接打开应用，复制并粘贴电脑显示的完整 HTTPS 私人地址。
4. 在电脑的「设置 → 手机连接」点「生成配对码」，在新应用中输入该码。配对码为 8 位数字，5 分钟内可用一次。原浏览器不必解绑。右上角「•••」可重新连接或更换电脑。丢失设备时请到电脑设置撤销该设备的授权。
5. 应用只申请网络权限。文件使用系统选择器，拍照通过系统相机，导出文件由本人选择目标。请将 Android System WebView 更新到当前版本。安装包不含主机地址、用户资料或访问令牌。覆盖安装请使用同一签名的后续版本，不要为更新随意卸载旧版。

构建：安装 JDK 和 Android SDK Platform 35、Build Tools 35.0.0，配置 JAVA_HOME 与 ANDROID_HOME，或传入 `-JavaHome`、`-SdkRoot`。编译验证用 `./clients/android/Build.ps1 -CheckOnly`。首次创建签名身份使用 `-InitializeSigningKey`；后续只运行 `./clients/android/Build.ps1`。签名身份在当前用户的本机保护目录，口令由 Windows DPAPI 保护，不随 APK、源码或课程备份分发。若迁移电脑，请先用原账户单独保管签名身份，丢失后无法用新签名覆盖旧安装。主机进程启动时加载核对过的安装包及摘要；替换后正常重启 CML 服务。

## iPad / iPhone

**长期使用：主屏幕 App。** 安装并登录 [Tailscale](https://tailscale.com/docs/install/ios)。使用 Safari 打开训练台首页（地址以斜杠结束，不是 /install）。轻点「共享」，必要时选择「查看更多」，轻点「添加到主屏幕」。如有「作为网页 App 打开」则开启，再点「添加」。从新图标进去，按提示配对。本模式使用独立窗口，不需要 Xcode 或每周签名。横屏可并排看主讲和追问，较窄窗口只显示当前对话。详见 [Apple 主屏幕说明](https://support.apple.com/zh-hans/guide/ipad/ipad8f1f7a29/ipados)。

**可选：原生外壳工程。** 将 CML-iPad-Source.zip 传到 iPad，使用「文件」解压，再用 Apple 的 Swift Playground 打开 CML.swiftpm，选择运行 App。需支持 Swift 5.9 的版本和 iPadOS 17 或更高版本。该工程以 SwiftUI 与 WKWebView 连接同一私人地址，不附带 Apple 开发团队或分发证书。它是源工程，不是可点装的 IPA。在 Swift Playground 中运行不等于签名安装或上架，参见 [Apple 运行说明](https://support.apple.com/zh-cn/guide/playgrounds-ipad/itc650868b1f/ipados)。

如需原生安装，可在 Mac 的 Xcode 打开工程，选择自己的签名团队和唯一的 Bundle ID，连接 iPad 后编译运行。Apple 免费个人团队的预置描述文件 7 天后到期；更长期的分发需按 Apple 的签名和分发规则办理。[Apple 账户说明](https://developer.apple.com/cn/help/account/basics/about-your-developer-account)。Windows 不提供 iPadOS SDK；本项目的 Windows 验收只检查源文件、资源结构及 WebKit 浏览体验，不能代替 Apple 端编译与真机测试。

## 复验

- `node scripts/verify.mjs --full` 核对安装页以及配对和撤销流程，还会在平板尺寸下复验课堂与原有业务。默认使用本机 Edge；设置 CML_WEBKIT=1 且已安装匹配的 Playwright WebKit 后，可在 WebKit 下重跑平板流程。
- 已有两个客户端 SDK、安卓构建工具和本机 CML.exe 时，设置 CML_CHECK_CLIENTS=1 再运行完整复验，同时检查 Android 资源与字节码。在 Windows 上编译并启动隐藏的 WebView2 窗口，另核对 Apple 工程文件清单。校验模式不会生成签名或读取签名口令。
- 安卓实机和模拟器分别验证。私人 HTTPS 入口、Windows 安装及恢复需另验。不把模拟器当成用户手机，不把独立客户端当成离线主库。
