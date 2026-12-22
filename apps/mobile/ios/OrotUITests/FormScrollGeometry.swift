import CoreGraphics
import Foundation

/// Compute one gesture from captured public frames, in UIKit points. Never combine later AX reads with these coordinates.
struct FormScrollGeometry {
    let application: CGRect
    let viewport: CGRect
    private static let coordinateTolerance: CGFloat = 0.0001

    init?(application: CGRect, scroll: CGRect, keyboard: CGRect?, reservedKeyboard: CGRect? = nil) {
        guard Self.valid(application), Self.valid(scroll) else { return nil }
        var visible = scroll.intersection(application)
        // A supplied reservation is a constraint, not an observation that the keyboard is currently present.
        for keyboard in [keyboard, reservedKeyboard].compactMap(\.self) {
            guard Self.valid(keyboard) else { return nil }
            visible.size.height = min(visible.maxY, keyboard.minY) - visible.minY
        }
        guard Self.valid(visible) else { return nil }
        self.application = application
        viewport = visible
    }

    /// Exclude actual buttons, not transparent dock gaps, before deciding an input is exposed.
    static func unobstructedScrollFrame(_ scroll: CGRect, target: CGRect?, controls: [CGRect]) -> CGRect {
        var usable = scroll
        for control in controls where control.intersects(scroll) {
            if let target, control.maxX <= target.minX || control.minX >= target.maxX {
                continue
            }
            usable.size.height = max(0, min(usable.maxY, control.minY) - usable.minY)
        }
        return usable
    }

    /// Include a valid floating composer overlay unless the revealed target is the overlay or a descendant.
    static func floatingComposerOcclusion(_ frame: CGRect?, targetIsOverlayOrDescendant: Bool) -> CGRect? {
        !targetIsOverlayOrDescendant ? frame.flatMap { valid($0) ? $0 : nil } : nil
    }

    /// Require a valid 44-point navigation control to fit inside its observed container frame.
    static func containsNavigationControl(_ control: CGRect, in bar: CGRect) -> Bool {
        valid(control) && valid(bar) && control.width >= 44 && control.height >= 44 && bar.insetBy(dx: -1, dy: -1).contains(control)
    }

    /// Only one window containing one identified scroll establishes ownership.
    static func uniqueOwnerIndex(_ matchingCounts: [Int]) -> Int? {
        let owners = matchingCounts.indices.filter { matchingCounts[$0] > 0 }
        return owners.count == 1 && matchingCounts[owners[0]] == 1 ? owners[0] : nil
    }

    /// An observed target must have the same unique window owner as the scroll.
    static func matchingOwnerIndex(scrollCounts: [Int], targetCounts: [Int]?) -> Int? {
        guard let owner = uniqueOwnerIndex(scrollCounts) else { return nil }
        guard let targetCounts else { return owner }
        return targetCounts.count == scrollCounts.count && uniqueOwnerIndex(targetCounts) == owner ? owner : nil
    }

    /// Derive clipping from this evaluation while retaining an explicitly reserved frame.
    static func current(application: CGRect, scroll: CGRect, keyboard: CGRect?, input: CGRect?, referenceSize: CGSize?, reservedKeyboard: CGRect? = nil) -> Self? {
        guard let geometry = Self(application: application, scroll: scroll, keyboard: keyboard, reservedKeyboard: reservedKeyboard) else { return nil }
        guard let keyboard, let input, let referenceSize else { return geometry }
        guard let reservation = geometry.keyboardReservation(keyboard, for: input, referenceSize: referenceSize) else { return nil }
        return Self(application: application, scroll: scroll, keyboard: keyboard, reservedKeyboard: reservation)
    }

    /// Match the window owning every unique stage node; unrelated AX windows do not establish ownership.
    static func stageOwnerIndex(frames: [CGRect], observed: CGRect?, counts: [[Int]]) -> Int? {
        guard let first = counts.first, let owner = uniqueOwnerIndex(first), frames.indices.contains(owner),
              counts.allSatisfy({ $0.count == frames.count && uniqueOwnerIndex($0) == owner }),
              valid(frames[owner]), observed.map({ stableStageFrame(frames[owner], $0) }) ?? true
        else { return nil }
        return owner
    }

    /// A projection not required by the stage is either absent, or unique and held by the same owner.
    static func acceptsOptionalStageMarker(global: Int, owned: Int) -> Bool {
        (0 ... 1).contains(global) && global == owned
    }

    enum ClassificationStartAction: String {
        case start, expand

        static let startLabel = "선택한 AI로 분류"
        static let expandLabel = "전체 화면으로 내용 보기"
        static let closeLabel = "확대 화면 닫기"

        static func resolve(
            label: String, isButton: Bool, enabled: Bool, hittable: Bool,
            global: Int, owned: Int, frame: CGRect, circleSlot: CGRect, owner: CGRect,
            inExpandedReader: Bool,
        ) -> Self? {
            guard global == 1, owned == 1, isButton, enabled, hittable,
                  FormScrollGeometry.valid(frame), frame.width >= 44, frame.height >= 44,
                  FormScrollGeometry.valid(circleSlot), FormScrollGeometry.valid(owner),
                  abs(frame.width - frame.height) <= 1
            else { return nil }
            let center = CGPoint(x: frame.midX, y: frame.midY)
            guard circleSlot.insetBy(dx: -1, dy: -1).contains(frame), owner.contains(center) else { return nil }
            if label == startLabel {
                return .start
            }
            return label == expandLabel && !inExpandedReader ? .expand : nil
        }
    }

    static func stableStageFrame(_ left: CGRect, _ right: CGRect) -> Bool {
        guard valid(left), valid(right) else { return false }
        return abs(left.minX - right.minX) <= 1 && abs(left.minY - right.minY) <= 1
            && abs(left.width - right.width) <= 1 && abs(left.height - right.height) <= 1
    }

    /// An observation separates passive text edge reach from interactive control containment.
    struct ReadingObservation {
        let frame: CGRect
        let geometry: FormScrollGeometry
    }

    func readingBounds(_ frame: CGRect, bottom: Bool) -> CGRect {
        guard Self.valid(frame) else { return .null }
        guard frame.height > viewport.height else { return frame }
        let height = min(44, frame.height)
        return CGRect(x: frame.minX, y: bottom ? frame.maxY - height : frame.minY, width: frame.width, height: height)
    }

    /// Require stable text and viewport sizes, both whole edge bands, and real relative motion if they cannot fit together.
    static func provesReadingEdgeReach(top: ReadingObservation, bottom: ReadingObservation) -> Bool {
        let a = top.geometry
        let b = bottom.geometry
        guard abs(top.frame.width - bottom.frame.width) <= 1, abs(top.frame.height - bottom.frame.height) <= 1,
              abs(a.viewport.width - b.viewport.width) <= 1, abs(a.viewport.height - b.viewport.height) <= 1,
              a.contains(a.readingBounds(top.frame, bottom: false)), b.contains(b.readingBounds(bottom.frame, bottom: true))
        else { return false }
        let advance = (top.frame.minY - a.viewport.minY) - (bottom.frame.minY - b.viewport.minY)
        return top.frame.height <= a.viewport.height || (advance > 0 && advance + 1 >= top.frame.height - a.viewport.height)
    }

    func containsAction(_ frame: CGRect) -> Bool {
        frame.width >= 44 && frame.height >= 44 && contains(frame)
    }

    /// A focused AX frame can contain only the visible slice. Retain the previously observed height as a minimum, not an unproved full extent.
    func contains(_ target: CGRect, referenceSize: CGSize? = nil) -> Bool {
        guard Self.valid(target) else { return false }
        if let referenceSize {
            guard Self.valid(referenceSize), abs(target.width - referenceSize.width) <= Self.coordinateTolerance,
                  target.height + Self.coordinateTolerance >= referenceSize.height else { return false }
        }
        // A control outside the measured horizontal lane is not reachable even when its vertical slice fits.
        return target.minX >= viewport.minX - Self.coordinateTolerance && target.maxX <= viewport.maxX + Self.coordinateTolerance &&
            target.minY >= viewport.minY - Self.coordinateTolerance && target.maxY <= viewport.maxY + Self.coordinateTolerance
    }

    /// The keyboard AX frame can omit its prediction surface. A bottom-clipped input supplies a stricter observed edge for the scroll constraint.
    func keyboardReservation(_ keyboard: CGRect, for target: CGRect, referenceSize: CGSize) -> CGRect? {
        guard Self.valid(keyboard), Self.valid(target), Self.valid(referenceSize),
              abs(target.width - referenceSize.width) <= Self.coordinateTolerance else { return nil }
        // Top clipping or an offscreen keyboard does not establish a new bottom boundary.
        guard keyboard.intersects(application), target.height + Self.coordinateTolerance < referenceSize.height,
              target.minY > viewport.minY + Self.coordinateTolerance else { return keyboard }
        let top = min(keyboard.minY, target.maxY)
        let reservation = CGRect(x: keyboard.minX, y: top, width: keyboard.width, height: keyboard.maxY - top)
        return Self.valid(reservation) ? reservation : nil
    }

    /// Scroll beside a focused editor; dragging within it can move its caret or scroll its text instead of the form.
    func horizontalPosition(outside target: CGRect) -> CGFloat? {
        guard Self.valid(target) else { return nil }
        let leftEnd = min(max(target.minX, viewport.minX), viewport.maxX)
        let rightStart = min(max(target.maxX, viewport.minX), viewport.maxX)
        let left = leftEnd - viewport.minX
        let right = viewport.maxX - rightStart
        guard max(left, right) > 0 else { return nil }
        let x = right >= left ? rightStart + right / 2 : viewport.minX + left / 2
        return (x - viewport.minX) / viewport.width
    }

    /// Keep a form drag outside the editor even when reflow leaves no visible side gutter.
    func gestureOutsideEditor(_ editor: CGRect, target: CGRect?, towardTop: Bool, maximumScrollFraction: CGFloat) -> (start: CGVector, end: CGVector)? {
        guard Self.valid(editor) else { return nil }
        if !viewport.intersects(editor) {
            return gesture(target: target, towardTop: towardTop, horizontalPosition: 0.5, maximumScrollFraction: maximumScrollFraction)
        }
        if let position = horizontalPosition(outside: editor) {
            return gesture(target: target, towardTop: towardTop, horizontalPosition: position, maximumScrollFraction: maximumScrollFraction, verticalBounds: editor)
        }
        let bands = [
            CGRect(x: viewport.minX, y: viewport.minY, width: viewport.width, height: editor.minY - viewport.minY),
            CGRect(x: viewport.minX, y: editor.maxY, width: viewport.width, height: viewport.maxY - editor.maxY),
        ]
        guard let band = bands.filter({ Self.valid($0) && $0.height >= 44 }).max(by: { $0.height < $1.height }) else { return nil }
        return gesture(target: target, towardTop: towardTop, horizontalPosition: 0.5, maximumScrollFraction: maximumScrollFraction, verticalBounds: band)
    }

    func gesture(target: CGRect?, towardTop: Bool, horizontalPosition: CGFloat, maximumScrollFraction: CGFloat = 0.45, verticalBounds: CGRect? = nil) -> (start: CGVector, end: CGVector)? {
        guard horizontalPosition.isFinite, (0 ... 1).contains(horizontalPosition),
              maximumScrollFraction.isFinite, maximumScrollFraction > 0, maximumScrollFraction <= 0.7 else { return nil }
        let measuredTarget = target.flatMap { Self.valid($0) ? $0 : nil }
        // Containment does not imply hittability under system chrome. If reveal
        // still needs a gesture, retain its search direction instead of oscillating
        // across the edge; measured clipping always takes precedence.
        let above = measuredTarget.map { contains($0) ? towardTop : $0.minY < viewport.minY } ?? towardTop
        // A keyboard can appear between AX observation and touch delivery. Stay beside
        // the same visible editor vertically too, without treating that band as visibility proof.
        var gestureViewport = viewport
        if let verticalBounds {
            guard Self.valid(verticalBounds) else { return nil }
            let top = max(viewport.minY, verticalBounds.minY)
            let bottom = min(viewport.maxY, verticalBounds.maxY)
            gestureViewport = CGRect(x: viewport.minX, y: top, width: viewport.width, height: bottom - top)
            guard Self.valid(gestureViewport) else { return nil }
        }
        let travelLimit = gestureViewport.height * maximumScrollFraction
        let overflow = measuredTarget.map { above ? viewport.minY - $0.minY : $0.maxY - viewport.maxY } ?? travelLimit
        // Virtualized lists can opt into longer travel while an offscreen row is being located.
        // The 70% ceiling keeps both endpoints inside the viewport from the existing 25%/75% origins.
        var requestedDistance = max(overflow + 8, 30)
        if let measuredTarget, overflow > 0, viewport.intersects(measuredTarget) {
            let clearance = viewport.height - measuredTarget.height
            // Center a nearly fitting target instead of overshooting its opposite edge. In the
            // tight transcript viewport, a 30-point UIKit drag moved the content only 20 points.
            if clearance >= 0, overflow + clearance / 2 + 10 < requestedDistance {
                requestedDistance = overflow + clearance / 2 + 10
            }
        }
        let distance = min(requestedDistance, travelLimit)
        let x = viewport.minX + viewport.width * horizontalPosition - application.minX
        let y = gestureViewport.minY + gestureViewport.height * (above ? 0.25 : 0.75) - application.minY
        let endY = y + (above ? distance : -distance)
        guard [x, y, endY].allSatisfy(\.isFinite) else { return nil }
        return (CGVector(dx: x, dy: y), CGVector(dx: x, dy: endY))
    }

    /// Reference dimensions must be finite and positive before comparing observed extents.
    private static func valid(_ size: CGSize) -> Bool {
        size.width.isFinite && size.height.isFinite && size.width > 0 && size.height > 0
    }

    /// A large multiline input exposes its leading touch band, never a proxy for a clipped button.
    static func leadingTranscriptTouchBand(_ frame: CGRect, isTextView: Bool) -> CGRect {
        let side: CGFloat = 44
        guard isTextView, frame.width >= side, frame.height >= side else { return .null }
        return CGRect(x: frame.minX, y: frame.minY, width: side, height: side)
    }

    /// Finite components can still overflow their calculated frame edges.
    static func valid(_ rect: CGRect) -> Bool {
        !rect.isNull && !rect.isInfinite && rect.size.width > 0 && rect.size.height > 0 &&
            [rect.origin.x, rect.origin.y, rect.width, rect.height, rect.minX, rect.minY, rect.maxX, rect.maxY].allSatisfy(\.isFinite)
    }
}
