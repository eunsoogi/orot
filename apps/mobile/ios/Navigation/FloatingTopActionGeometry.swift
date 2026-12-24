#if canImport(CoreGraphics)
    import CoreGraphics
#endif
import Foundation

/// The shared rule for buttons at the top, for the screens that UIKit draws.
///
/// The values and formulas are those of `src/layout/floatingTopActionGeometry.ts`;
/// `topActionNativeGeometry.test.ts` fails when one of them differs. Every native
/// screen takes place, size and gap from here and has no values of its own.
enum FloatingTopActionGeometry {
    static let target: CGFloat = 44
    static let gap: CGFloat = 8
    static let trailing: CGFloat = 20
    /// A title beside the buttons needs this much room; with less it starts below.
    static let titleRoom: CGFloat = 120
    /// The one-line title of a root screen, whose centre is the line of Settings.
    static let titleTop: CGFloat = 24
    static let titleFontSize: CGFloat = 34
    static let titleLineHeight: CGFloat = 42

    /// How far the centre of the buttons is below the safe top, or below the edge of a
    /// sheet. Outside the default text size a title is as high as its font, up to the next pixel.
    static func line(fontScale: CGFloat, displayScale: CGFloat) -> CGFloat {
        let title = fontScale == 1
            ? titleLineHeight
            : (titleFontSize * fontScale * displayScale).rounded(.up) / displayScale
        return titleTop + title / 2
    }

    /// First free point below the buttons, for what cannot share their line.
    static func clearance(line: CGFloat) -> CGFloat {
        line + target / 2 + gap
    }

    static func run(_ count: Int) -> CGFloat {
        count > 0 ? CGFloat(count) * target + CGFloat(count - 1) * gap : 0
    }

    /// How many buttons a line holds; the rest goes to More, never to a second row.
    static func capacity(width: CGFloat) -> Int {
        max(1, Int(((width - 2 * trailing + gap) / (target + gap)).rounded(.down)))
    }

    /// How far the row moves in from its trailing edge to stay clear of a camera or a fold.
    static func offset(right: CGFloat, minimumLeft: CGFloat, top: CGFloat, width: CGFloat, obstacles: [CGRect]) -> CGFloat {
        var edge = right
        for frame in obstacles.sorted(by: { $0.minX > $1.minX })
            where frame.minY < top + target && frame.maxY > top && frame.minX < edge && frame.maxX > edge - width
        {
            edge = frame.minX - gap
        }
        return min(max(0, right - minimumLeft - width), right - edge)
    }

    /// The buttons of one row, first to last, inside the safe frame of their window or sheet.
    static func frames(count: Int, safe: CGRect, line: CGFloat, obstacles: [CGRect] = []) -> [CGRect] {
        let width = run(count)
        let right = safe.maxX - trailing
        let top = safe.minY + line - target / 2
        let moved = offset(right: right, minimumLeft: safe.minX + gap, top: top, width: width, obstacles: obstacles)
        return (0 ..< count).map { index in
            CGRect(x: right - moved - width + CGFloat(index) * (target + gap), y: top, width: target, height: target)
        }
    }
}
