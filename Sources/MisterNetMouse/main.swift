import AppKit
import InputCapture
import JavaScriptCore
import SvelteAppKit

/// Milestone 1: a window whose content is the Svelte bundle (dist/app.js, in the app's Resources, or
/// the file named by MNM_JS), fed by the event tap.
///
/// `--snapshot <png>`: feeds a few made-up events (no permission needed), writes the window's
/// content to <png> and quits. Used to check the UI.
final class AppDelegate: NSObject, NSApplicationDelegate {
	private var window: NSWindow!
	private let host = SvelteHost()
	private let tap = InputTap()
	private let injector = Injector()

	func applicationDidFinishLaunching(_ notification: Notification) {
		window = NSWindow(
			contentRect: NSRect(x: 0, y: 0, width: 480, height: 640),
			styleMask: [.titled, .closable, .miniaturizable, .resizable],
			backing: .buffered, defer: false)
		window.title = "Mister Net Mouse"
		window.center()
		window.contentView = host.view

		installBridge()
		guard let url = Self.bundleURL() else { fatalError("app.js not found: run ./run.sh (or set MNM_JS)") }
		do { try host.load(contentsOf: url) } catch { fatalError("can't read \(url.path): \(error)") }

		window.makeKeyAndOrderFront(nil)
		NSApp.activate()

		let args = CommandLine.arguments
		if let i = args.firstIndex(of: "--snapshot"), i + 1 < args.count {
			snapshot(to: URL(fileURLWithPath: args[i + 1]))
		}
	}

	func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

	/// `__mnm` for src/ui/host.ts, and the calls back into it.
	private func installBridge() {
		let context = host.runtime.context
		let tap = self.tap
		let native = JSValue(newObjectIn: context)!
		let trusted: @convention(block) () -> Bool = { InputTap.isTrusted }
		let requestTrust: @convention(block) () -> Void = { InputTap.requestTrust() }
		let start: @convention(block) () -> Bool = { tap.start() }
		let stop: @convention(block) () -> Void = { tap.stop() }
		let screens: @convention(block) () -> [[String: Any]] = { Screens.list() }
		// setRemote(on, x, y): x, y (global display coordinates) where to put the cursor when off; NaN = leave it.
		let setRemote: @convention(block) (Bool, Double, Double) -> Void = { on, x, y in
			tap.setRemote(on, at: x.isNaN || y.isNaN ? nil : CGPoint(x: x, y: y))
		}
		let heartbeat: @convention(block) () -> Void = { tap.heartbeat() }
		// inject(kind, a, b): "move" x y · "button" n down(0/1) · "scroll" dy dx · "key" code down(0/1)
		let injector = self.injector
		let inject: @convention(block) (String, Double, Double) -> Void = { kind, a, b in
			switch kind {
			case "move": injector.move(to: CGPoint(x: a, y: b))
			case "button": injector.button(Int(a), down: b != 0)
			case "scroll": injector.scroll(dy: a, dx: b)
			case "key": injector.key(Int(a), down: b != 0)
			default: break
			}
		}
		native.setObject(trusted, forKeyedSubscript: "trusted" as NSString)
		native.setObject(requestTrust, forKeyedSubscript: "requestTrust" as NSString)
		native.setObject(start, forKeyedSubscript: "start" as NSString)
		native.setObject(stop, forKeyedSubscript: "stop" as NSString)
		native.setObject(screens, forKeyedSubscript: "screens" as NSString)
		native.setObject(setRemote, forKeyedSubscript: "setRemote" as NSString)
		native.setObject(heartbeat, forKeyedSubscript: "heartbeat" as NSString)
		native.setObject(inject, forKeyedSubscript: "inject" as NSString)
		context.setObject(native, forKeyedSubscript: "__mnm" as NSString)

		tap.onEvents = { [weak context] batch in
			context?.objectForKeyedSubscript("__mnmEvents")?.call(withArguments: [batch])
		}
		NotificationCenter.default.addObserver(
			forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
		) { [weak context] _ in
			context?.objectForKeyedSubscript("__mnmScreensChanged")?.call(withArguments: [])
		}
	}

	private func snapshot(to file: URL) {
		let main = Screens.list().first { $0["main"] as? Bool == true }
		let w = (main?["width"] as? CGFloat).map(Double.init) ?? 1512
		tap.feed([
			["type": "move", "x": w - 1, "y": 400.0, "dx": 12.0, "dy": 0.0, "drag": false, "count": 30],
			["type": "down", "button": 0, "x": w - 1, "y": 400.0, "clicks": 1],
			["type": "up", "button": 0, "x": w - 1, "y": 400.0, "clicks": 1],
			["type": "flags", "code": 0x37, "flags": Double(0x0010_0000)],
			["type": "keydown", "code": 0x08, "repeat": false, "flags": Double(0x0010_0000)],
			["type": "keyup", "code": 0x08, "repeat": false, "flags": Double(0x0010_0000)],
			["type": "scroll", "dx": 0.0, "dy": -24.0]
		])
		DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [self] in
			let view = window.contentView!
			view.layoutSubtreeIfNeeded()
			guard let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { exit(1) }
			view.cacheDisplay(in: view.bounds, to: rep)
			do {
				try rep.representation(using: .png, properties: [:])!.write(to: file)
				exit(0)
			} catch {
				FileHandle.standardError.write("snapshot: \(error)\n".data(using: .utf8)!)
				exit(1)
			}
		}
	}

	private static func bundleURL() -> URL? {
		if let path = ProcessInfo.processInfo.environment["MNM_JS"] { return URL(fileURLWithPath: path) }
		return Bundle.main.url(forResource: "app", withExtension: "js")
	}
}

// Opened from Finder or `open`: no terminal, so console output goes to ~/Library/Logs/MisterNetMouse.log.
if isatty(STDOUT_FILENO) == 0 {
	let log = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/MisterNetMouse.log").path
	freopen(log, "w", stdout)
	freopen(log, "a", stderr)
	setvbuf(stdout, nil, _IOLBF, 0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
