import ApplicationServices
import CoreGraphics
import Foundation

/// Watches this Mac's mouse and keyboard with a Quartz event tap, on a thread of its own, and hands
/// the events over in batches on the main thread (about 120 a second).
///
/// The tap is an active one (`.defaultTap`), which needs the Accessibility permission. In remote mode
/// (`setRemote`) it swallows mouse and key events, so they only go to the other computer, and the
/// cursor stays frozen. Two ways out that don't depend on the JavaScript side: ⌃⌥⌘Esc, and a
/// watchdog that gives input back when `heartbeat()` hasn't been called for 2 s. Either one adds a
/// `{type: "forcedLocal", reason}` event. Moves and scrolls are coalesced between batches.
///
/// Events are dictionaries, ready for JavaScript (see src/core/events.ts).
public final class InputTap {
	public typealias Event = [String: Any]

	/// Called on the main thread.
	public var onEvents: (([Event]) -> Void)?

	public private(set) var isRunning = false

	private let lock = NSLock()
	private var pending: [Event] = []
	private var move: (x: Double, y: Double, dx: Double, dy: Double, drag: Bool, count: Int)?
	private var scroll: (dx: Double, dy: Double)?

	private var thread: Thread?
	private var runLoop: CFRunLoop?
	private var port: CFMachPort?
	private var flushTimer: Timer?

	// Remote mode, guarded by `lock` (the tap thread reads it).
	private var remote = false
	private var deadline = Date.distantFuture
	/// Keys that went down while local: their key-up goes to the Mac even in remote mode.
	private var localKeys = Set<Int64>()
	private static let watchdog: TimeInterval = 2

	public init() {}

	deinit { stop() }

	// MARK: Permission

	public static var isTrusted: Bool { AXIsProcessTrusted() }

	/// Shows the system's prompt, which opens Privacy & Security › Accessibility.
	public static func requestTrust() {
		let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
		_ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
	}

	// MARK: Start and stop

	/// Creates the tap and starts its thread. False when the tap can't be created: no permission.
	@discardableResult
	public func start() -> Bool {
		if isRunning { return true }
		let types: [CGEventType] = [
			.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
			.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp,
			.scrollWheel, .keyDown, .keyUp, .flagsChanged
		]
		let mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
		guard let port = CGEvent.tapCreate(
			tap: .cgSessionEventTap,
			place: .headInsertEventTap,
			options: .defaultTap,
			eventsOfInterest: mask,
			callback: tapCallback,
			userInfo: Unmanaged.passUnretained(self).toOpaque()
		) else { return false }
		self.port = port

		let ready = DispatchSemaphore(value: 0)
		let thread = Thread { [weak self] in
			guard let self, let source = CFMachPortCreateRunLoopSource(nil, port, 0) else { ready.signal(); return }
			self.runLoop = CFRunLoopGetCurrent()
			CFRunLoopAddSource(self.runLoop, source, .commonModes)
			CGEvent.tapEnable(tap: port, enable: true)
			ready.signal()
			CFRunLoopRun()
		}
		thread.name = "InputTap"
		thread.qualityOfService = .userInteractive
		thread.start()
		ready.wait()
		self.thread = thread

		flushTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 120, repeats: true) { [weak self] _ in self?.flush() }
		isRunning = true
		return true
	}

	public func stop() {
		guard isRunning else { return }
		setRemote(false, at: nil)
		flushTimer?.invalidate()
		flushTimer = nil
		if let port { CGEvent.tapEnable(tap: port, enable: false); CFMachPortInvalidate(port) }
		if let runLoop { CFRunLoopStop(runLoop) }
		port = nil
		runLoop = nil
		thread = nil
		isRunning = false
		flush()
	}

	// MARK: Remote mode

	/// On: swallow input and freeze the cursor. Off: give input back, the cursor at `point` (global
	/// display coordinates) if given. Call on the main thread.
	public func setRemote(_ on: Bool, at point: CGPoint?) {
		lock.lock()
		remote = on
		deadline = on ? Date().addingTimeInterval(Self.watchdog) : .distantFuture
		lock.unlock()
		if !on, let point { CGWarpMouseCursorPosition(point) }
		// Disassociated, the cursor stays put while mouse events keep their deltas.
		CGAssociateMouseAndMouseCursorPosition(on ? 0 : 1)
	}

	/// Keeps remote mode alive: the JavaScript side calls it while the pointer is remote.
	public func heartbeat() {
		lock.lock()
		if remote { deadline = Date().addingTimeInterval(Self.watchdog) }
		lock.unlock()
	}

	/// Holds `lock`. Called on the tap thread.
	private func forceLocal(_ reason: String) {
		remote = false
		deadline = .distantFuture
		flushCoalesced()
		pending.append(["type": "forcedLocal", "reason": reason])
		DispatchQueue.main.async { CGAssociateMouseAndMouseCursorPosition(1) }
	}

	// MARK: Events

	/// Adds events as if the tap had seen them: for snapshots and tests without the permission.
	public func feed(_ events: [Event]) {
		lock.lock()
		pending.append(contentsOf: events)
		lock.unlock()
		flush()
	}

	/// Records the event; true to swallow it (remote mode).
	fileprivate func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
		if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
			// The system turns a slow tap off: turn it back on.
			if let port { CGEvent.tapEnable(tap: port, enable: true) }
			return false
		}
		// Our own injections (input from the other computer): pass, don't record.
		if event.getIntegerValueField(.eventSourceUserData) == Injector.marker { return false }
		let location = event.location
		lock.lock()
		defer { lock.unlock() }

		if remote {
			if Date() > deadline { forceLocal("watchdog") }
			let hotkey: CGEventFlags = [.maskControl, .maskAlternate, .maskCommand]
			if type == .keyDown, event.getIntegerValueField(.keyboardEventKeycode) == 0x35,
			   event.flags.intersection(hotkey) == hotkey {
				forceLocal("hotkey")
				return true
			}
		}
		if type == .keyDown || type == .keyUp {
			let code = event.getIntegerValueField(.keyboardEventKeycode)
			if type == .keyDown, !remote { localKeys.insert(code) }
			if type == .keyUp, localKeys.remove(code) != nil, remote {
				return false // went down on the Mac: let the Mac see it go up, don't forward it
			}
		}

		switch type {
		case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
			let dx = Double(event.getIntegerValueField(.mouseEventDeltaX))
			let dy = Double(event.getIntegerValueField(.mouseEventDeltaY))
			let drag = type != .mouseMoved
			if let m = move {
				move = (location.x, location.y, m.dx + dx, m.dy + dy, m.drag || drag, m.count + 1)
			} else {
				move = (location.x, location.y, dx, dy, drag, 1)
			}
		case .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseUp, .rightMouseUp, .otherMouseUp:
			flushCoalesced()
			let down = type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown
			pending.append([
				"type": down ? "down" : "up",
				"button": Int(event.getIntegerValueField(.mouseEventButtonNumber)),
				"x": location.x, "y": location.y,
				"clicks": Int(event.getIntegerValueField(.mouseEventClickState))
			])
		case .scrollWheel:
			let dx = event.getDoubleValueField(.scrollWheelEventPointDeltaAxis2)
			let dy = event.getDoubleValueField(.scrollWheelEventPointDeltaAxis1)
			scroll = ((scroll?.dx ?? 0) + dx, (scroll?.dy ?? 0) + dy)
		case .keyDown, .keyUp:
			flushCoalesced()
			pending.append([
				"type": type == .keyDown ? "keydown" : "keyup",
				"code": Int(event.getIntegerValueField(.keyboardEventKeycode)),
				"repeat": event.getIntegerValueField(.keyboardEventAutorepeat) != 0,
				"flags": Double(event.flags.rawValue)
			])
		case .flagsChanged:
			flushCoalesced()
			pending.append([
				"type": "flags",
				"code": Int(event.getIntegerValueField(.keyboardEventKeycode)),
				"flags": Double(event.flags.rawValue)
			])
		default:
			break
		}
		// Modifier changes always reach the Mac too, so it never keeps a modifier stuck down.
		return remote && type != .flagsChanged
	}

	/// Moves the coalesced move and scroll into `pending`, to keep the order with clicks and keys. Holds `lock`.
	private func flushCoalesced() {
		if let m = move {
			pending.append(["type": "move", "x": m.x, "y": m.y, "dx": m.dx, "dy": m.dy, "drag": m.drag, "count": m.count])
			move = nil
		}
		if let s = scroll {
			pending.append(["type": "scroll", "dx": s.dx, "dy": s.dy])
			scroll = nil
		}
	}

	private func flush() {
		lock.lock()
		flushCoalesced()
		let batch = pending
		pending = []
		lock.unlock()
		if !batch.isEmpty { onEvents?(batch) }
	}
}

private func tapCallback(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent, userInfo: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
	if let userInfo, Unmanaged<InputTap>.fromOpaque(userInfo).takeUnretainedValue().handle(type, event) {
		return nil // remote mode: the event goes to the other computer only
	}
	return Unmanaged.passUnretained(event)
}
