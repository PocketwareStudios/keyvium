import AppKit
import InputCapture
import JavaScriptCore
import SvelteAppKit

/// A menu bar app: a status item whose menu shows where the pointer is and opens the window, whose
/// content is the Svelte bundle (dist/app.js, in the app's Resources, or the file named by MNM_JS).
/// Closing the window keeps the app running; Quit is in the menu. No Dock icon (LSUIElement).
///
/// `--snapshot <png>`: feeds a few made-up events (no permission needed), writes the window's
/// content to <png> and quits. Used to check the UI.
final class AppDelegate: NSObject, NSApplicationDelegate {
	private var window: NSWindow!
	private var statusItem: NSStatusItem!
	private let statusLine = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")
	private let host = SvelteHost()
	private let tap = InputTap()
	private let injector = Injector()
	private let map = ScreenMap()

	/// Keeps App Nap from slowing the hidden app down: the agent drops a Mac that answers late.
	/// The Mac may still sleep.
	private let awake = ProcessInfo.processInfo.beginActivity(
		options: .userInitiatedAllowingIdleSystemSleep, reason: "Sharing the mouse and keyboard")

	func applicationDidFinishLaunching(_ notification: Notification) {
		window = NSWindow(
			contentRect: NSRect(x: 0, y: 0, width: 500, height: 820),
			styleMask: [.titled, .closable, .miniaturizable, .resizable],
			backing: .buffered, defer: false)
		window.title = "Mister Net Mouse"
		window.isReleasedWhenClosed = false // closing only hides it: the app keeps running
		window.center()
		window.contentView = host.view
		installStatusItem()
		installShortcuts()

		installBridge()
		guard let url = Self.bundleURL() else { fatalError("app.js not found: run ./run.sh (or set MNM_JS)") }
		do { try host.load(contentsOf: url) } catch { fatalError("can't read \(url.path): \(error)") }

		let args = CommandLine.arguments
		// --hidden (e.g. when started at login): only the menu bar item.
		if !args.contains("--hidden") { showWindow() }

		if let i = args.firstIndex(of: "--snapshot"), i + 1 < args.count {
			snapshot(to: URL(fileURLWithPath: args[i + 1]))
		}
	}

	func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

	/// Opening the app again (Finder, `open`) shows the window.
	func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
		showWindow()
		return true
	}

	@objc private func showWindow() {
		window.makeKeyAndOrderFront(nil)
		NSApp.activate(ignoringOtherApps: true)
	}

	private func installStatusItem() {
		statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
		let image = NSImage(systemSymbolName: "computermouse", accessibilityDescription: "Mister Net Mouse")
		image?.isTemplate = true
		statusItem.button?.image = image
		let menu = NSMenu()
		statusLine.isEnabled = false
		menu.addItem(statusLine)
		menu.addItem(.separator())
		let open = NSMenuItem(title: "Open Mister Net Mouse", action: #selector(showWindow), keyEquivalent: "")
		open.target = self
		menu.addItem(open)
		menu.addItem(.separator())
		menu.addItem(NSMenuItem(title: "Quit Mister Net Mouse", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
		statusItem.menu = menu
	}

	/// Without a Dock icon this menu is never seen, but its shortcuts work in the window: the way to quit
	/// when the menu bar item is hidden.
	private func installShortcuts() {
		guard NSApp.mainMenu == nil else { return }
		let menu = NSMenu()
		menu.addItem(NSMenuItem(title: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
		menu.addItem(NSMenuItem(title: "Quit Mister Net Mouse", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
		let item = NSMenuItem()
		item.submenu = menu
		NSApp.mainMenu = NSMenu()
		NSApp.mainMenu?.addItem(item)
	}

	/// The dropdown's choice, once its menu closes.
	@objc private func picked(_ item: NSMenuItem) {
		host.runtime.context.objectForKeyedSubscript("__mnmPicked")?.call(withArguments: [item.tag])
	}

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
		// setStatus(text): the first line of the menu bar menu, e.g. "Pointer on ubuntu-imac".
		let statusLine = self.statusLine
		let setStatus: @convention(block) (String) -> Void = { text in statusLine.title = text }
		// setMap(map): what the map of the screens shows; __mnmMapDrag(x, y, magnet, done) while dragging.
		let setMap: @convention(block) ([String: Any]) -> Void = { [weak self] content in
			guard let self else { return }
			self.map.content = ScreenMap.Content(content)
			// Svelte may still be putting its elements in place.
			DispatchQueue.main.async { self.map.attach(in: self.host.view) }
		}
		native.setObject(CommandLine.arguments.contains("--snapshot"), forKeyedSubscript: "picture" as NSString)
		native.setObject(setMap, forKeyedSubscript: "setMap" as NSString)
		map.onDrag = { [weak context] x, y, magnet, done in
			context?.objectForKeyedSubscript("__mnmMapDrag")?.call(withArguments: [x, y, magnet, done])
		}
		// setTray(on): the menu bar item.
		let setTray: @convention(block) (Bool) -> Void = { [weak self] on in self?.statusItem.isVisible = on }
		native.setObject(setTray, forKeyedSubscript: "setTray" as NSString)
		// showMenu(titles, selected): a dropdown under the pointer; __mnmPicked(index) if one is chosen.
		let showMenu: @convention(block) ([String], Int) -> Void = { [weak self] titles, selected in
			// Later: the menu runs its own event loop, which must not happen inside a call from JS.
			DispatchQueue.main.async {
				guard let self else { return }
				let menu = NSMenu()
				for (i, title) in titles.enumerated() {
					let item = NSMenuItem(title: title, action: #selector(self.picked(_:)), keyEquivalent: "")
					item.target = self
					item.tag = i
					item.state = i == selected ? .on : .off
					menu.addItem(item)
				}
				menu.popUp(positioning: menu.item(withTag: selected), at: NSEvent.mouseLocation, in: nil)
			}
		}
		native.setObject(showMenu, forKeyedSubscript: "showMenu" as NSString)
		// inject(kind, a, b): "move" x y · "button" n down(0/1) · "scroll" dy dx · "key" code state(0 up, 1 down, 2 held)
		let injector = self.injector
		let inject: @convention(block) (String, Double, Double) -> Void = { kind, a, b in
			switch kind {
			case "move": injector.move(to: CGPoint(x: a, y: b))
			case "button": injector.button(Int(a), down: b != 0)
			case "scroll": injector.scroll(dy: a, dx: b)
			case "key": injector.key(Int(a), state: Int(b))
			default: break
			}
		}
		// clipboard(): the general pasteboard's text, "" if none. setClipboard(text) replaces it.
		let clipboard: @convention(block) () -> String = { NSPasteboard.general.string(forType: .string) ?? "" }
		let setClipboard: @convention(block) (String) -> Void = { text in
			NSPasteboard.general.clearContents()
			NSPasteboard.general.setString(text, forType: .string)
		}
		// The secure channel's primitives (src/core/secure.ts) and new pairing codes.
		let crypto = JSValue(newObjectIn: context)!
		let x25519: @convention(block) () -> [String] = { ChannelCrypto.x25519() }
		let shared: @convention(block) (String, String) -> String = { ChannelCrypto.shared($0, $1) }
		let hkdf: @convention(block) (String, String, String, Int) -> String = { ChannelCrypto.hkdf($0, $1, $2, $3) }
		let seal: @convention(block) (String, Double, String) -> String = { ChannelCrypto.seal($0, $1, $2) }
		let open: @convention(block) (String, Double, String) -> String = { ChannelCrypto.open($0, $1, $2) }
		let newCode: @convention(block) () -> String = { ChannelCrypto.newCode() }
		crypto.setObject(x25519, forKeyedSubscript: "x25519" as NSString)
		crypto.setObject(shared, forKeyedSubscript: "shared" as NSString)
		crypto.setObject(hkdf, forKeyedSubscript: "hkdf" as NSString)
		crypto.setObject(seal, forKeyedSubscript: "seal" as NSString)
		crypto.setObject(open, forKeyedSubscript: "open" as NSString)
		crypto.setObject(newCode, forKeyedSubscript: "newCode" as NSString)
		native.setObject(crypto, forKeyedSubscript: "crypto" as NSString)
		native.setObject(clipboard, forKeyedSubscript: "clipboard" as NSString)
		native.setObject(setClipboard, forKeyedSubscript: "setClipboard" as NSString)
		native.setObject(trusted, forKeyedSubscript: "trusted" as NSString)
		native.setObject(requestTrust, forKeyedSubscript: "requestTrust" as NSString)
		native.setObject(start, forKeyedSubscript: "start" as NSString)
		native.setObject(stop, forKeyedSubscript: "stop" as NSString)
		native.setObject(screens, forKeyedSubscript: "screens" as NSString)
		native.setObject(setRemote, forKeyedSubscript: "setRemote" as NSString)
		native.setObject(heartbeat, forKeyedSubscript: "heartbeat" as NSString)
		native.setObject(inject, forKeyedSubscript: "inject" as NSString)
		native.setObject(setStatus, forKeyedSubscript: "setStatus" as NSString)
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
app.setActivationPolicy(.accessory) // menu bar only, no Dock icon
app.run()
