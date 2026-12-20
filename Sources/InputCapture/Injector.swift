import AppKit
import CoreGraphics

/// Posts mouse and keyboard events on this Mac for input that comes from the other computer (when the
/// other one is authoritative). Needs the Accessibility permission, like the tap.
///
/// Every event carries `marker` in its source user data, so `InputTap` lets it through without
/// recording it: our own injections never loop back to the other computer.
public final class Injector {
	public static let marker: Int64 = 0x4B_564D // "KVM"

	private let source = CGEventSource(stateID: .hidSystemState)
	private var position = CGPoint.zero
	private var buttons = Set<Int>()
	private var modifiers = Set<Int>()
	private var capsLock = false
	private var lastClick: (button: Int, time: TimeInterval, at: CGPoint, count: Int)?
	/// The held key this Mac repeats, as a real keyboard would (posted events don't repeat by themselves).
	private var repeating: (code: Int, timer: Timer)?
	/// Last sign from the other computer that the key is still down: its own repeats.
	private var heldAt: TimeInterval = 0
	/// No sign for this long: the key-up was lost; stop repeating.
	private static let heldTimeout: TimeInterval = 1.0

	public init() {}

	public func move(to point: CGPoint) {
		position = point
		let type: CGEventType
		let button: CGMouseButton
		if buttons.contains(0) { type = .leftMouseDragged; button = .left }
		else if buttons.contains(1) { type = .rightMouseDragged; button = .right }
		else if let other = buttons.first { type = .otherMouseDragged; button = CGMouseButton(rawValue: UInt32(other)) ?? .center }
		else { type = .mouseMoved; button = .left }
		guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
		post(event)
	}

	/// 0 left, 1 right, 2 middle, 3 back, 4 forward.
	public func button(_ b: Int, down: Bool) {
		if down { buttons.insert(b) } else { buttons.remove(b) }
		let type: CGEventType = switch b {
		case 0: down ? .leftMouseDown : .leftMouseUp
		case 1: down ? .rightMouseDown : .rightMouseUp
		default: down ? .otherMouseDown : .otherMouseUp
		}
		guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: position,
		                          mouseButton: CGMouseButton(rawValue: UInt32(b)) ?? .left) else { return }
		event.setIntegerValueField(.mouseEventClickState, value: Int64(clickCount(b, down: down)))
		post(event)
	}

	/// In 1/120 notches (Linux hi-res wheel units), positive = up / right.
	public func scroll(dy: Double, dx: Double) {
		// About 40 points per notch, close to a Mac mouse wheel click.
		let y = Int32((dy / 120 * 40).rounded())
		let x = Int32((-dx / 120 * 40).rounded())
		guard y != 0 || x != 0,
		      let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: y, wheel2: x, wheel3: 0)
		else { return }
		post(event)
	}

	/// macOS virtual key code; state 0 up, 1 down, 2 still held (the other computer's own repeat).
	/// Modifier keys (⌘ ⇧ ⌥ ⌃, caps lock) become flagsChanged events. A held key repeats here at the
	/// rate set in System Settings › Keyboard, while state-2 calls keep coming.
	public func key(_ code: Int, state: Int) {
		if state == 2 {
			if repeating?.code == code { heldAt = ProcessInfo.processInfo.systemUptime }
			return
		}
		let down = state != 0
		if Self.modifierFlag(code) != nil || code == 0x39 {
			if code == 0x39 {
				if down { capsLock.toggle() } else { return }
			} else if down { modifiers.insert(code) } else { modifiers.remove(code) }
			guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down) else { return }
			event.type = .flagsChanged
			event.flags = flags()
			post(event)
			return
		}
		if down { startRepeat(code) } else if repeating?.code == code { stopRepeat() }
		guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down) else { return }
		event.flags = flags()
		post(event)
	}

	/// Like a Mac keyboard: only the last key pressed repeats, after the initial delay.
	private func startRepeat(_ code: Int) {
		stopRepeat()
		heldAt = ProcessInfo.processInfo.systemUptime
		let timer = Timer(timeInterval: NSEvent.keyRepeatInterval, repeats: true) { [weak self] _ in self?.repeatTick(code) }
		timer.fireDate = Date(timeIntervalSinceNow: NSEvent.keyRepeatDelay)
		RunLoop.main.add(timer, forMode: .common)
		repeating = (code, timer)
	}

	private func stopRepeat() {
		repeating?.timer.invalidate()
		repeating = nil
	}

	private func repeatTick(_ code: Int) {
		guard repeating?.code == code else { return }
		// The other side repeats only after its own delay (250 ms on Linux): allow for that, then stop.
		if ProcessInfo.processInfo.systemUptime - heldAt > max(Self.heldTimeout, NSEvent.keyRepeatDelay + 0.5) {
			stopRepeat()
			return
		}
		guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: true) else { return }
		event.flags = flags()
		// Not marked as a repeat: with press-and-hold on (macOS's default), a marked repeat of a letter
		// opens the accent menu, which then ignores the keys that follow from the other computer. Plain
		// key-downs make held letters repeat, as they do on the Linux keyboard being typed on.
		post(event)
	}

	private func flags() -> CGEventFlags {
		var f: CGEventFlags = []
		for code in modifiers { if let m = Self.modifierFlag(code) { f.insert(m) } }
		if capsLock { f.insert(.maskAlphaShift) }
		return f
	}

	private static func modifierFlag(_ code: Int) -> CGEventFlags? {
		switch code {
		case 0x37, 0x36: .maskCommand
		case 0x38, 0x3c: .maskShift
		case 0x3a, 0x3d: .maskAlternate
		case 0x3b, 0x3e: .maskControl
		default: nil
		}
	}

	/// 1, 2, 3… for presses of the same button close in time and place, like a real double click.
	private func clickCount(_ b: Int, down: Bool) -> Int {
		let now = ProcessInfo.processInfo.systemUptime
		if !down { return lastClick?.button == b ? lastClick!.count : 1 }
		var count = 1
		if let last = lastClick, last.button == b, now - last.time < NSEvent.doubleClickInterval,
		   abs(last.at.x - position.x) < 5, abs(last.at.y - position.y) < 5 {
			count = last.count + 1
		}
		lastClick = (b, now, position, count)
		return count
	}

	private func post(_ event: CGEvent) {
		event.setIntegerValueField(.eventSourceUserData, value: Self.marker)
		event.post(tap: .cghidEventTap)
	}
}
