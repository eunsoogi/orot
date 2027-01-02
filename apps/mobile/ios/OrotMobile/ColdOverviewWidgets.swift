import UIKit

/// What At a Glance has drawn, read from the native views after React placed them. Text and
/// colors are reduced to hashes that differ in every process, are compared in memory and are
/// never written: the record receives only the widget's name and the kind of difference.
struct ColdOverviewDrawing: Equatable {
    /// In the scroll view's content, so scrolling alone moves nothing.
    var frame = CGRect.zero
    var loading = false
    var texts: [Int] = []
    var marks: [Int] = []
    var parts: [CGRect] = []

    static let screen = "overview-screen"
    static let splash = "startup-surface"
    /// The scene under the splash. It is large and never contains the splash.
    static let coveredScene = "startup-retained-scene"

    static let roots: [String: ColdOverviewWidget] = [
        "overview-recent-changes-section": .recentChanges,
        "overview-artifact-daily-report": .dailyReport,
        "overview-metric-tile-possibilities": .possibilities,
        "overview-metric-tile-health-summary": .healthPatterns,
        "overview-next-visit-panel": .nextVisit,
        "overview-artifact-visit-questions": .visitQuestions,
        "overview-metric-tile-sleep": .sleep,
        "overview-metric-tile-heartRate": .heartRate,
        "overview-metric-tile-bodyMass": .bodyMass,
        "overview-metric-tile-steps": .steps,
        "overview-metric-tile-workouts": .workouts,
        "overview-metric-tile-bloodPressure": .bloodPressure,
    ]

    static func find(_ identifier: String, in view: UIView, skipping skipped: String? = nil) -> UIView? {
        if view.accessibilityIdentifier == identifier {
            return view
        }
        if let skipped, view.accessibilityIdentifier == skipped {
            return nil
        }
        for child in view.subviews {
            if let found = find(identifier, in: child, skipping: skipped) {
                return found
            }
        }
        return nil
    }

    /// Every widget in the screen, also below the fold. A widget inside another is its own.
    static func read(_ screen: UIView) -> [ColdOverviewWidget: ColdOverviewDrawing] {
        var content = screen.superview
        while let view = content, !(view is UIScrollView) {
            content = view.superview
        }
        var result: [ColdOverviewWidget: ColdOverviewDrawing] = [:]
        var waiting = [screen]
        while let view = waiting.popLast() {
            guard isVisible(view) else { continue }
            if let widget = view.accessibilityIdentifier.flatMap({ roots[$0] }) {
                var drawing = ColdOverviewDrawing(frame: rounded(view.convert(view.bounds, to: content)))
                drawing.collect(view, root: view)
                result[widget] = drawing
            }
            waiting += view.subviews
        }
        return result
    }

    static func changes(from old: ColdOverviewDrawing?, to new: ColdOverviewDrawing?) -> [ColdOverviewChangeKind] {
        guard let old, let new else {
            return old == nil ? (new == nil ? [] : [.appeared]) : [.disappeared]
        }
        guard old != new else { return [] }
        var kinds: [ColdOverviewChangeKind] = []
        if old.loading != new.loading {
            kinds.append(.loadingLine)
        }
        if old.texts.count == new.texts.count, old.texts != new.texts {
            kinds.append(.value)
        }
        if old.marks.count == new.marks.count, old.marks != new.marks {
            kinds.append(.look)
        }
        if new.texts.count > old.texts.count || new.marks.count > old.marks.count {
            kinds.append(.partAppeared)
        }
        if new.texts.count < old.texts.count || new.marks.count < old.marks.count {
            kinds.append(.partDisappeared)
        }
        if old.frame.size != new.frame.size {
            kinds.append(.size)
        }
        // Something can also move inside a widget that keeps its own place.
        if old.frame.origin != new.frame.origin || kinds.isEmpty {
            kinds.append(.position)
        }
        return kinds
    }

    private mutating func collect(_ view: UIView, root: UIView) {
        guard Self.isVisible(view) else { return }
        let identifier = view.accessibilityIdentifier ?? ""
        if view !== root, Self.roots[identifier] != nil {
            return
        }
        // A placeholder pulses and a spinner turns by itself, so only their presence counts.
        if identifier.hasPrefix("overview-widget-skeleton-") || identifier.hasSuffix("-progress") {
            loading = true
            return
        }
        if let spinner = view as? UIActivityIndicatorView {
            loading = loading || spinner.isAnimating
            return
        }
        if let drawing = view as? OrotColdOverviewDrawingSource {
            collectChart(drawing, view: view)
            // This source owns its hosted or drawn content; visiting internal
            // rendering views would double-count marks and labels.
            return
        } else if let text = ColdOverviewProperty.value("attributedText", of: view) as? NSAttributedString {
            // A blank line only reserves its height.
            if text.string.contains(where: { !$0.isWhitespace }) {
                texts.append(text.string.hashValue)
                marks.append(Self.style(text, view))
                addPart(view, root)
            }
        } else if let image = view as? UIImageView {
            if let drawn = image.image {
                marks.append(Self.hash([drawn.hash, Self.color(image.tintColor, view), Int(view.alpha * 100)]))
                addPart(view, root)
            }
        } else if Self.paints(view) {
            marks.append(Self.hash([
                Self.color(view.backgroundColor, view), Int(view.alpha * 100), Int(view.layer.cornerRadius * 10),
                Int(view.layer.borderWidth * 10), Self.color(view.layer.borderColor.map(UIColor.init(cgColor:)), view),
            ]))
            addPart(view, root)
        }
        for child in view.subviews {
            collect(child, root: root)
        }
    }

    /// Read first-party mounted drawing inputs instead of inspecting vendor
    /// view classes or ivars. Only process-local fingerprints are retained.
    private mutating func collectChart(_ source: OrotColdOverviewDrawingSource, view: UIView) {
        let drawing = source.coldOverviewDrawingSnapshot()
        texts += (drawing["labels"] as? [String] ?? []).map(\.hashValue)
        marks += (drawing["marks"] ?? []).map { Self.hash([Self.chartValue($0, view), Int(view.alpha * 100)]) }
    }

    private static func chartValue(_ value: Any, _ view: UIView) -> Int {
        switch value {
        case let number as NSNumber:
            let n = number.doubleValue
            return n.isFinite ? ((n * 100).rounded()).hashValue : 0
        case let label as String:
            return label.hashValue
        case let drawn as UIColor:
            return color(drawn, view)
        case let list as [Any]:
            return hash(list.map { chartValue($0, view) })
        case let object as [String: Any]:
            return hash(object.keys.sorted().flatMap { key in
                [key.hashValue, object[key].map { chartValue($0, view) } ?? 0]
            })
        default:
            return 0
        }
    }

    private mutating func addPart(_ view: UIView, _ root: UIView) {
        parts.append(Self.rounded(view.convert(view.bounds, to: root)))
    }

    /// Without lengths: another text in the same style is a change of the value only.
    private static func style(_ text: NSAttributedString, _ view: UIView) -> Int {
        var values = [Int(view.alpha * 100)]
        text.enumerateAttributes(in: NSRange(location: 0, length: text.length)) { attributes, _, _ in
            values += [color(attributes[.foregroundColor] as? UIColor, view), (attributes[.font] as? UIFont)?.hash ?? 0]
        }
        return hash(values)
    }

    private static func isVisible(_ view: UIView) -> Bool {
        !view.isHidden && view.alpha > 0.01
    }

    private static func paints(_ view: UIView) -> Bool {
        (view.backgroundColor?.resolvedColor(with: view.traitCollection).cgColor.alpha ?? 0) > 0 || view.layer.borderWidth > 0
    }

    private static func color(_ color: UIColor?, _ view: UIView) -> Int {
        hash(color?.resolvedColor(with: view.traitCollection).cgColor.components?.map { Int(($0 * 255).rounded()) } ?? [])
    }

    private static func hash(_ values: [Int]) -> Int {
        var hasher = Hasher()
        hasher.combine(values)
        return hasher.finalize()
    }

    /// Half a point is below what a person can see and above rounding in layout.
    private static func rounded(_ rect: CGRect) -> CGRect {
        func half(_ value: CGFloat) -> CGFloat {
            (value * 2).rounded() / 2
        }
        return CGRect(x: half(rect.minX), y: half(rect.minY), width: half(rect.width), height: half(rect.height))
    }
}

/// Reads React's existing attributed text property without relying on a native chart vendor.
enum ColdOverviewProperty {
    static func value(_ name: String, of object: NSObject) -> Any? {
        object.responds(to: Selector((name))) ? object.value(forKey: name) : nil
    }
}
