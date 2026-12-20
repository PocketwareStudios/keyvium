// swift-tools-version: 6.0
import PackageDescription

let package = Package(
	name: "Keyvium",
	platforms: [.macOS(.v14)],
	dependencies: [
		// The svelte-appkit checkout.
		.package(path: "../svelte-appkit")
	],
	targets: [
		// Event tap and display list: no UI, no JavaScript.
		.target(name: "InputCapture", swiftSettings: [.swiftLanguageMode(.v5)]),
		.executableTarget(
			name: "Keyvium",
			dependencies: ["InputCapture", .product(name: "SvelteAppKit", package: "svelte-appkit")],
			swiftSettings: [.swiftLanguageMode(.v5)]
		)
	]
)
