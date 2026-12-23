// swift-tools-version: 6.1
import PackageDescription

let package = Package(
    name: "WebUITunnel",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "WebUITunnel", targets: ["WebUITunnel"])],
    dependencies: [
        .package(url: "https://github.com/apple/swift-nio-ssh.git", exact: "0.15.5"),
        .package(url: "https://github.com/apple/swift-nio.git", exact: "2.90.0")
    ],
    targets: [
        .target(name: "WebUITunnel", dependencies: [
            .product(name: "NIOSSH", package: "swift-nio-ssh"),
            .product(name: "NIOCore", package: "swift-nio"),
            .product(name: "NIOPosix", package: "swift-nio")
        ]),
        .testTarget(name: "WebUITunnelTests", dependencies: ["WebUITunnel"])
    ],
    swiftLanguageModes: [.v5]
)
