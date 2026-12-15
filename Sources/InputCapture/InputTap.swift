import ApplicationServices
import CoreGraphics
import Foundation

/// Watches this Mac's mouse and keyboard with a Quartz event tap, on a thread of its own, and hands
/// the events over in batches on the main thread (about 60 a second).
///
/// The tap is an active one (`.defaultTap`) that lets every event through for now. That needs the
/// Accessibility permission, the same one milestone 3 needs to swallow events while the pointer is on
/// the other computer. Moves and scrolls are coalesced between batches.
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

		flushTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.flush() }
		isRunning = true
		return true
	}

	public func stop() {
		guard isRunning else { return }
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

	// MARK: Events

	/// Adds events as if the tap had seen them: for snapshots and tests without the permission.
	public func feed(_ events: [Event]) {
		lock.lock()
		pending.append(contentsOf: events)
		lock.unlock()
		flush()
	}

	fileprivate func handle(_ type: CGEventType, _ event: CGEvent) {
		if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
			// The system turns a slow tap off: turn it back on.
			if let port { CGEvent.tapEnable(tap: port, enable: true) }
			return
		}
		let location = event.location
		lock.lock()
		defer { lock.unlock() }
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
	if let userInfo {
		Unmanaged<InputTap>.fromOpaque(userInfo).takeUnretainedValue().handle(type, event)
	}
	return Unmanaged.passUnretained(event) // let it through (milestone 3: return nil while remote)
}
