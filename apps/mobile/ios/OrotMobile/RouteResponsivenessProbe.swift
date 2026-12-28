#if OROT_TESTS
    import UIKit
    import UIKit.UIGestureRecognizerSubclass

    /// Closed screen names. Each matches saved content, never a route container or a loading state.
    enum ResponsivenessScreen: String {
        case overview, records, memory, schedule, diet, settings
        case memoryDetail = "memory-detail"

        init?(content identifier: String) {
            switch identifier {
            case "overview-next-visit-details", "overview-recent-change-steps", "overview-recent-change-sleep",
                 "overview-recent-change-heartRate", "overview-recent-change-bodyMass":
                self = .overview
            case "saved-memory-verbatim":
                self = .memoryDetail
            case "diet-meal-card-synthetic-responsiveness-meal":
                self = .diet
            case "settings-open-accounts":
                self = .settings
            case _ where identifier.hasPrefix("saved-memory-entry-"):
                self = .memory
            case _ where identifier.hasPrefix("schedule-event-bar-"):
                self = .schedule
            case _ where identifier.hasPrefix("records-recent-source-"):
                self = .records
            case _ where identifier.hasPrefix("medical-document-source-"):
                // Only a list row ends in its index; the same prefix also names loading and empty states.
                guard Int(identifier.dropFirst("medical-document-source-".count)) != nil else { return nil }
                self = .records
            default:
                return nil
            }
        }
    }

    /// Reads the live view tree without changing a view, a gesture or accessibility state.
    @MainActor
    struct ResponsivenessProbe {
        struct Match {
            let screen: ResponsivenessScreen
            let view: UIView
        }

        let window: UIWindow

        /// Displayed content in hierarchy order. Retained hidden tabs have zero alpha and are pruned.
        func displayed(where accepts: (ResponsivenessScreen) -> Bool) -> [Match] {
            var matches: [Match] = []
            var stack: [UIView] = [window]
            while let view = stack.popLast(), matches.count < 8 {
                guard !view.isHidden, view.alpha > 0.01 else { continue }
                if let identifier = view.accessibilityIdentifier, let screen = ResponsivenessScreen(content: identifier) {
                    if accepts(screen), !visibleRect(view).isEmpty {
                        matches.append(Match(screen: screen, view: view))
                    }
                    continue
                }
                stack.append(contentsOf: view.subviews.reversed())
            }
            return matches
        }

        /// Usable means that navigation has settled and a touch reaches this content or its own scroll view.
        func isUsable(_ match: Match) -> Bool {
            guard !isTransitioning(match.view) else { return false }
            let rect = visibleRect(match.view)
            var scroll: UIView? = match.view
            while let view = scroll, !(view is UIScrollView) {
                scroll = view.superview
            }
            // Floating navigation can cover part of a row, so any clear height is enough.
            return [0.25, 0.5, 0.75].contains { fraction in
                let point = CGPoint(x: rect.midX, y: rect.minY + rect.height * fraction)
                guard let hit = window.hitTest(point, with: nil) else { return false }
                if hit.isDescendant(of: match.view) {
                    return true
                }
                guard let scroll else { return hit !== window && match.view.isDescendant(of: hit) }
                return hit.isDescendant(of: scroll) && match.view.isDescendant(of: hit)
            }
        }

        /// An in-memory fingerprint detects changed text; neither it nor the text enters a receipt.
        func fingerprint(_ view: UIView) -> Int {
            var hasher = Hasher()
            var stack = [view]
            while let next = stack.popLast() {
                hasher.combine(next.accessibilityLabel)
                stack.append(contentsOf: next.subviews)
            }
            return hasher.finalize()
        }

        func visibleRect(_ view: UIView) -> CGRect {
            var rect = view.convert(view.bounds, to: window).intersection(window.bounds)
            var ancestor = view.superview
            while let current = ancestor, !rect.isEmpty {
                if current.clipsToBounds {
                    rect = rect.intersection(current.convert(current.bounds, to: window))
                }
                ancestor = current.superview
            }
            return rect
        }

        private func isTransitioning(_ view: UIView) -> Bool {
            var responder: UIResponder? = view
            while let current = responder {
                if let controller = current as? UIViewController, controller.transitionCoordinator != nil {
                    return true
                }
                responder = current.next
            }
            return false
        }
    }

    /// Compact pages return by a rightward swipe, whose drag time must stay apart from a tap.
    enum ResponsivenessGesture: String {
        case press, swipe

        init?(x: CGFloat, y: CGFloat) {
            if hypot(x, y) < 10 {
                self = .press
            } else if x >= 40, x > 2 * abs(y) {
                self = .swipe
            } else {
                // A scroll that reveals a row is not navigation.
                return nil
            }
        }
    }

    /// Reports one touch as a tap, a Back swipe or neither. It never recognizes, so the app's own gestures keep their timing.
    final class ResponsivenessTouchRecognizer: UIGestureRecognizer {
        /// Compact Back starts within this distance of the leading window edge.
        private static let edgeWidth: CGFloat = 20
        var onDown: ((_ time: TimeInterval, _ fromEdge: Bool) -> Void)?
        /// Carries no gesture when the touch became a scroll or was cancelled.
        var onEnd: ((_ gesture: ResponsivenessGesture?, _ release: TimeInterval) -> Void)?
        private var start: CGPoint?

        init() {
            super.init(target: nil, action: nil)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
        }

        override func touchesBegan(_ touches: Set<UITouch>, with _: UIEvent) {
            guard start == nil, let touch = touches.first else { return }
            let point = touch.location(in: view)
            start = point
            onDown?(touch.timestamp, point.x < Self.edgeWidth)
        }

        override func touchesEnded(_ touches: Set<UITouch>, with _: UIEvent) {
            if let start, let touch = touches.first {
                let end = touch.location(in: view)
                onEnd?(ResponsivenessGesture(x: end.x - start.x, y: end.y - start.y), touch.timestamp)
            }
            state = .failed
        }

        override func touchesCancelled(_: Set<UITouch>, with event: UIEvent) {
            onEnd?(nil, event.timestamp)
            state = .failed
        }

        override func reset() {
            super.reset()
            start = nil
        }

        override func canPrevent(_: UIGestureRecognizer) -> Bool {
            false
        }

        override func canBePrevented(by _: UIGestureRecognizer) -> Bool {
            false
        }
    }
#endif
