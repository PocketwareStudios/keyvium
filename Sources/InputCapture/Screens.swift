import AppKit
import CoreGraphics

/// The active displays, in global display coordinates (top-left of the main display is 0,0, y down):
/// the same space as `CGEvent.location`. See src/core/screens.ts.
public enum Screens {
	public static func list() -> [[String: Any]] {
		var count: UInt32 = 0
		guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else { return [] }
		var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
		guard CGGetActiveDisplayList(count, &ids, &count) == .success else { return [] }

		var names: [CGDirectDisplayID: String] = [:]
		for screen in NSScreen.screens {
			if let n = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
				names[n.uint32Value] = screen.localizedName
			}
		}
		return ids.prefix(Int(count)).map { id in
			let b = CGDisplayBounds(id)
			return [
				"id": Int(id),
				"name": names[id] ?? "Display \(id)",
				"main": CGDisplayIsMain(id) != 0,
				"x": b.origin.x, "y": b.origin.y, "width": b.width, "height": b.height
			]
		}
	}
}
