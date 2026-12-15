// swift-tools-version: 6.0
import PackageDescription

let package = Package(
	name: "MisterNetMouse",
	platforms: [.macOS(.v14)],
	dependencies: [
		// The svelte-appkit checkout.
		.package(path: "../../github/svelte-appkit")
	],
	targets: [
		// Event tap and display list: no UI, no JavaScript.
		.target(name: "InputCapture", swiftSettings: [.swiftLanguageMode(.v5)]),
		.executableTarget(
			name: "MisterNetMouse",
			dependencies: ["InputCapture", .product(name: "SvelteAppKit", package: "svelte-appkit")],
			swiftSettings: [.swiftLanguageMode(.v5)]
		)
	]
)
