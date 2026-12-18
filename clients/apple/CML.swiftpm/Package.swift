// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "Carbon Model Lab",
    platforms: [.iOS("17.0")],
    products: [
        .iOSApplication(
            name: "碳基小模型训练台",
            targets: ["StudyApp"],
            bundleIdentifier: "app.carbonmodellab.study",
            displayVersion: "3.0.0",
            bundleVersion: "30000",
            appIcon: .asset("AppIcon"),
            accentColor: .presetColor(.green),
            supportedDeviceFamilies: [.pad, .phone],
            supportedInterfaceOrientations: [
                .portrait, .landscapeLeft, .landscapeRight, .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ],
            capabilities: [
                .camera(purposeString: "仅在你选择拍照作答或上传资料时使用相机。"),
                .microphone(purposeString: "仅在你主动选择录制带声音的资料时使用。")
            ]
        )
    ],
    targets: [
        .executableTarget(name: "StudyApp", path: ".", resources: [.process("Assets.xcassets")])
    ]
)
