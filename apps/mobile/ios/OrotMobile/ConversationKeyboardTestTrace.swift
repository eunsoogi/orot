#if OROT_TESTS
    import UIKit

    /// The observation session binds all samples to the same initial key-window root.
    @MainActor
    final class ConversationHitTestRegistration {
        let session: String
        let owner: String
        let generation = UUID().uuidString
        private(set) weak var dockRoot: UIView?

        init(session: String, owner: String) {
            self.session = session
            self.owner = owner
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                .flatMap(\.windows).filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0.01 }
            dockRoot = windows.count == 1 ? windows.first?.rootViewController?.view : nil
            _ = dockRoot?.keyboardLayoutGuide
        }
    }

    /// Follows the presentation position of the owned keyboard guide while the two test gestures run.
    @MainActor
    final class ConversationKeyboardTestTrace: NSObject {
        private weak var root: UIView?
        private weak var window: UIWindow?
        private let windowBounds: CGRect
        private let marker = UIView()
        private var displayLink: CADisplayLink?
        private weak var input: UITextView?
        private var focusAccepted: Bool?
        private var baseline: Int?
        private var hideCount = 0
        private var firstTop: CGFloat?
        private var retreatTop: CGFloat?
        private var reversalTop: CGFloat?
        private var cleared = false
        private var lostOwner = false
        private var deadline: CFTimeInterval = 0
        private var timeline: [[String: Any]] = []
        private var droppedEvents = 0
        private var frameEvents = 0

        static func make(root: UIView?) -> ConversationKeyboardTestTrace? {
            guard ProcessInfo.processInfo.arguments.contains("-OROT_TEST_CONVERSATION_KEYBOARD_TRACE"),
                  let root, let window = root.window
            else { return nil }
            return ConversationKeyboardTestTrace(root: root, window: window)
        }

        private init(root: UIView, window: UIWindow) {
            self.root = root
            self.window = window
            windowBounds = window.bounds
            super.init()
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(hiding), name: UIResponder.keyboardWillHideNotification, object: nil)
            center.addObserver(self, selector: #selector(didHide), name: UIResponder.keyboardDidHideNotification, object: nil)
            center.addObserver(self, selector: #selector(willShow), name: UIResponder.keyboardWillShowNotification, object: nil)
            center.addObserver(self, selector: #selector(didShow), name: UIResponder.keyboardDidShowNotification, object: nil)
        }

        func arm() {
            guard let root, let window, owns(root, window), baseline == nil else { return }
            let inputs = descendants(of: root).compactMap { $0 as? UITextView }.filter {
                $0.window === window && $0.accessibilityIdentifier == "rag-conversation-input" && $0.isFirstResponder
            }
            guard inputs.count == 1 else { return }
            input = inputs[0]
            let guide = root.keyboardLayoutGuide
            let initial = root.convert(guide.layoutFrame, to: window).minY
            guard initial < window.bounds.maxY - root.safeAreaInsets.bottom - 1 else { return }
            marker.translatesAutoresizingMaskIntoConstraints = false
            marker.isUserInteractionEnabled = false
            marker.accessibilityElementsHidden = true
            root.addSubview(marker)
            NSLayoutConstraint.activate([
                marker.topAnchor.constraint(equalTo: guide.topAnchor),
                marker.leadingAnchor.constraint(equalTo: root.leadingAnchor),
                marker.widthAnchor.constraint(equalToConstant: 1),
                marker.heightAnchor.constraint(equalToConstant: 1),
            ])
            baseline = hideCount
            firstTop = initial
            record("armed", top: initial)
            deadline = CACurrentMediaTime() + 24
            let link = CADisplayLink(target: self, selector: #selector(sample))
            displayLink = link
            link.add(to: .main, forMode: .common)
        }

        var receipt: [String: Any] {
            let status = if lostOwner || baseline == nil {
                "unavailable"
            } else if reversalTop != nil {
                "reversed"
            } else if cleared {
                "fully-dismissed"
            } else {
                "inconclusive"
            }

            var result: [String: Any] = ["status": status, "hideCount": hideCount]
            result["baselineHideCount"] = baseline
            result["firstTop"] = firstTop
            result["retreatTop"] = retreatTop
            result["reversalTop"] = reversalTop
            result["focusAccepted"] = focusAccepted
            result["timeline"] = timeline
            result["droppedEvents"] = droppedEvents
            return result
        }

        func stop() {
            displayLink?.invalidate()
            displayLink = nil
            marker.removeFromSuperview()
            NotificationCenter.default.removeObserver(self)
        }

        /// Observe the UIKit editing boundary without replacing React Native's text view delegate.
        @objc private func didBeginEditing(_ note: Notification) {
            guard let input, note.object as? UITextView === input,
                  let root, let window, owns(root, window), input.window === window
            else { return }
            record("input-did-begin-editing")
        }

        @objc private func hiding(_ note: Notification) {
            if accepts(note) {
                hideCount += 1
                record("will-hide")
            }
        }

        @objc private func didHide(_ note: Notification) {
            guard accepts(note), let baseline, hideCount > baseline else { return }
            record("did-hide")
            if reversalTop == nil {
                cleared = true
            }
        }

        @objc private func willShow(_ note: Notification) {
            if accepts(note) {
                record("will-show")
            }
        }

        @objc private func didShow(_ note: Notification) {
            if accepts(note) {
                record("did-show")
            }
        }

        @objc private func sample(_ link: CADisplayLink) {
            guard let root, let window, owns(root, window) else {
                lostOwner = true
                stop()
                return
            }
            if link.timestamp >= deadline {
                stop()
                return
            }
            guard let baseline, hideCount > baseline, let firstTop,
                  let presentation = marker.layer.presentation()
            else { return }
            let top = root.convert(CGPoint(x: 0, y: presentation.frame.minY), to: window).y
            guard top.isFinite else { return }
            record("frame", top: top)
            guard !cleared, reversalTop == nil else { return }
            // A fresh show after the guide reached the home inset cannot count as a reversal.
            if top >= windowBounds.maxY - root.safeAreaInsets.bottom - 1 {
                cleared = true
                record("guide-retired", top: top)
            } else if let retreatTop, top < retreatTop - 1 {
                reversalTop = top
                record("reversal", top: top)
            } else if top > (retreatTop ?? firstTop) + 1 {
                retreatTop = top
                // Refocus through UIKit during the actual retreat. A second XCTest tap can wait for
                // idle and arrive after the keyboard is already gone. This seam is test-only.
                if focusAccepted == nil, let input, input.window === window, !input.isFirstResponder {
                    record("refocus-request", top: top)
                    NotificationCenter.default.addObserver(
                        self, selector: #selector(didBeginEditing),
                        name: UITextView.textDidBeginEditingNotification, object: input,
                    )
                    focusAccepted = input.becomeFirstResponder()
                    record(focusAccepted == true ? "refocus-accepted" : "refocus-rejected", top: top)
                }
            }
        }

        /// Record monotonic offsets from arming without collecting transcript content.
        private func record(_ event: String, top: CGFloat? = nil) {
            guard baseline != nil else { return }
            if event == "frame" {
                guard frameEvents < 120 else { droppedEvents += 1; return }
                frameEvents += 1
            }
            guard timeline.count < 180 else { droppedEvents += 1; return }
            var entry: [String: Any] = ["event": event, "time": CACurrentMediaTime(), "hideCount": hideCount]
            entry["top"] = top
            if event != "frame" {
                entry["inputIsFirstResponder"] = input?.isFirstResponder
            }
            timeline.append(entry)
        }

        private func descendants(of root: UIView) -> [UIView] {
            var pending = [root]
            var views: [UIView] = []
            while let view = pending.popLast(), views.count < 3000 {
                views.append(view)
                pending.append(contentsOf: view.subviews)
            }
            return pending.isEmpty ? views : []
        }

        private func owns(_ root: UIView, _ window: UIWindow) -> Bool {
            window.isKeyWindow && root.window === window && window.rootViewController?.viewIfLoaded === root &&
                window.bounds == windowBounds && root.convert(root.bounds, to: window) == windowBounds
        }

        private func accepts(_ note: Notification) -> Bool {
            guard let root, let window, owns(root, window), let screen = window.windowScene?.screen,
                  (note.object as? UIScreen).map({ $0 === screen }) ?? true
            else { return false }
            return (note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool) != false
        }
    }
#endif
