import AppKit

/// The map of both computers' screens. It draws what src/ui/App.svelte gives it and reports drags back;
/// where the screens may go is decided there (src/core/placement.ts). It sits on the `img` element whose
/// alt is "screen-map": svelte-appkit has no element to draw on.
final class ScreenMap: NSView {
	struct Content {
		var fixed: [CGRect] = []
		var moving: [CGRect] = []
		var fixedName = ""
		var movingName = ""
		var place = CGPoint.zero
		var seams: [(CGPoint, CGPoint)] = []
	}

	var content = Content() { didSet { needsDisplay = true; window?.invalidateCursorRects(for: self) } }
	/// x, y: the wished place; how close counts as lined up, in the same units; whether it was let go.
	var onDrag: ((CGFloat, CGFloat, CGFloat, Bool) -> Void)?
	private var drag: (mouse: CGPoint, place: CGPoint, moved: Bool)?

	override var isFlipped: Bool { true }
	override var mouseDownCanMoveWindow: Bool { false }
	override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

	/// Room for the moving screens on every side of the fixed ones, so the scale holds during a drag.
	private var view: (scale: CGFloat, origin: CGPoint) {
		let fixed = content.fixed.reduce(CGRect.null) { $0.union($1) }
		let moving = content.moving.reduce(CGRect.null) { $0.union($1) }
		guard !fixed.isNull else { return (1, .zero) }
		let area = moving.isNull ? fixed : fixed.insetBy(dx: -moving.width, dy: -moving.height)
		let scale = min((bounds.width - 16) / area.width, (bounds.height - 16) / area.height)
		return (scale, CGPoint(x: bounds.midX - area.midX * scale, y: bounds.midY - area.midY * scale))
	}

	private func onView(_ r: CGRect) -> CGRect {
		let v = view
		return CGRect(x: r.minX * v.scale + v.origin.x, y: r.minY * v.scale + v.origin.y, width: r.width * v.scale, height: r.height * v.scale)
	}

	override func draw(_ dirtyRect: NSRect) {
		NSColor.quaternarySystemFill.setFill()
		NSBezierPath(roundedRect: bounds, xRadius: 8, yRadius: 8).fill()
		draw(content.fixed, content.fixedName, fill: .systemGray.withAlphaComponent(0.45))
		draw(content.moving, content.movingName, fill: .controlAccentColor.withAlphaComponent(drag == nil ? 0.45 : 0.7))
		NSColor.systemBlue.setStroke()
		let v = view
		for (a, b) in content.seams {
			let line = NSBezierPath()
			line.move(to: CGPoint(x: a.x * v.scale + v.origin.x, y: a.y * v.scale + v.origin.y))
			line.line(to: CGPoint(x: b.x * v.scale + v.origin.x, y: b.y * v.scale + v.origin.y))
			line.lineWidth = 4
			line.lineCapStyle = .round
			line.stroke()
		}
	}

	private func draw(_ screens: [CGRect], _ name: String, fill: NSColor) {
		for screen in screens {
			let path = NSBezierPath(roundedRect: onView(screen).insetBy(dx: 1, dy: 1), xRadius: 4, yRadius: 4)
			fill.setFill()
			path.fill()
			NSColor.separatorColor.setStroke()
			path.stroke()
		}
		// The name once, on the largest screen.
		guard let largest = screens.max(by: { $0.width * $0.height < $1.width * $1.height }) else { return }
		let style = NSMutableParagraphStyle()
		style.alignment = .center
		style.lineBreakMode = .byTruncatingTail
		let text = NSAttributedString(string: name, attributes: [
			.font: NSFont.systemFont(ofSize: 11, weight: .medium), .foregroundColor: NSColor.labelColor, .paragraphStyle: style
		])
		let box = onView(largest).insetBy(dx: 4, dy: 0)
		let height = text.size().height
		text.draw(in: CGRect(x: box.minX, y: box.midY - height / 2, width: box.width, height: height))
	}

	override func resetCursorRects() {
		for screen in content.moving { addCursorRect(onView(screen), cursor: .openHand) }
	}

	override func mouseDown(with event: NSEvent) {
		let p = convert(event.locationInWindow, from: nil)
		guard content.moving.contains(where: { onView($0).contains(p) }) else { return }
		drag = (p, content.place, false)
		needsDisplay = true
	}

	override func mouseDragged(with event: NSEvent) { follow(event, done: false) }

	override func mouseUp(with event: NSEvent) {
		// A click without a move changes nothing.
		if drag?.moved == true { follow(event, done: true) }
		drag = nil
		needsDisplay = true
	}

	private func follow(_ event: NSEvent, done: Bool) {
		guard let drag else { return }
		self.drag?.moved = true
		let p = convert(event.locationInWindow, from: nil)
		let scale = view.scale
		onDrag?(drag.place.x + (p.x - drag.mouse.x) / scale, drag.place.y + (p.y - drag.mouse.y) / scale, 6 / scale, done)
	}

	/// Onto the placeholder in the Svelte content, once it is there.
	func attach(in root: NSView) {
		guard superview == nil, let place = Self.find("screen-map", in: root) else { return }
		translatesAutoresizingMaskIntoConstraints = false
		place.addSubview(self)
		NSLayoutConstraint.activate([
			leadingAnchor.constraint(equalTo: place.leadingAnchor), trailingAnchor.constraint(equalTo: place.trailingAnchor),
			topAnchor.constraint(equalTo: place.topAnchor), bottomAnchor.constraint(equalTo: place.bottomAnchor)
		])
	}

	private static func find(_ label: String, in view: NSView) -> NSView? {
		if view.accessibilityLabel() == label { return view }
		for child in view.subviews { if let found = find(label, in: child) { return found } }
		return nil
	}
}

extension ScreenMap.Content {
	/// From a `ScreenMap` object of src/ui/host.ts.
	init(_ d: [String: Any]) {
		func n(_ v: Any?) -> CGFloat { CGFloat((v as? NSNumber)?.doubleValue ?? 0) }
		func point(_ v: Any?) -> CGPoint { let p = v as? [String: Any]; return CGPoint(x: n(p?["x"]), y: n(p?["y"])) }
		func rects(_ v: Any?) -> [CGRect] {
			(v as? [[String: Any]] ?? []).map { CGRect(x: n($0["x"]), y: n($0["y"]), width: n($0["width"]), height: n($0["height"])) }
		}
		fixed = rects(d["fixed"])
		moving = rects(d["moving"])
		fixedName = d["fixedName"] as? String ?? ""
		movingName = d["movingName"] as? String ?? ""
		place = point(d["place"])
		seams = (d["seams"] as? [[String: Any]] ?? []).map { (point($0["from"]), point($0["to"])) }
	}
}
