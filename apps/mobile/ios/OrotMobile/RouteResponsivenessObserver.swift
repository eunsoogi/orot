#if OROT_TESTS
    import UIKit

    enum ResponsivenessWriterStage: String {
        case started, queried, settled, failed
    }

    /// Follows one press or foreground return at a time and publishes only closed names and elapsed milliseconds.
    /// Times share the system uptime clock of `UITouch.timestamp`; frame times are the next display deadline.
    @MainActor
    final class RouteResponsivenessObserver: NSObject {
        static let shared = RouteResponsivenessObserver()
        private enum Kind: String {
            case mount, press, swipe, resume
        }

        /// Ordered from best to worst, so a receipt keeps the worst state that any frame displayed.
        private enum Continuity: Int {
            case retained, replaced, changed, covered, blank
            var name: String {
                ["retained", "replaced", "changed", "covered", "blank"][rawValue]
            }
        }

        private struct Content {
            weak var view: UIView?
            let screen: ResponsivenessScreen
            let fingerprint: Int
        }

        private struct Pending {
            var kind: Kind
            let origin: ResponsivenessScreen?
            let start: TimeInterval
            /// Nil while the finger is still down.
            var release: TimeInterval?
            var content: Content?
            var presented: TimeInterval?
            var usable: TimeInterval?
            var continuity = Continuity.retained
            var previousFrame: TimeInterval
            var longestFrameGap: TimeInterval = 0
            var longestProbe: TimeInterval = 0
            var writer: [ResponsivenessWriterStage: TimeInterval] = [:]
            /// A Back swipe outlasts one write, so its write starts at release instead of touch-down.
            var writesAtRelease = false
        }

        private static let resumeWindow: TimeInterval = 1.5
        private static let settledWindow: TimeInterval = 0.5
        private static let deadline: TimeInterval = 30
        private weak var window: UIWindow?
        private var requestWriter: ((Int) -> Void)?
        private var publish: ((String) -> Void)?
        private var link: CADisplayLink?
        private var pending: Pending?
        private var shown: Content?
        private var lastScreen: ResponsivenessScreen?
        private var sequence = 0
        private var modalFirstLayout: ModalFirstLayoutProbe?

        func arm(requestWriter: ((Int) -> Void)?, publish: @escaping (String) -> Void) {
            guard window == nil, modalFirstLayout == nil, let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .flatMap(\.windows).first(where: \.isKeyWindow) else { return }
            self.window = window
            self.requestWriter = requestWriter
            self.publish = publish
            let recognizer = ResponsivenessTouchRecognizer()
            recognizer.onDown = { [weak self] in self?.press(at: $0, fromEdge: $1) }
            recognizer.onEnd = { [weak self] in self?.release($0, at: $1) }
            window.addGestureRecognizer(recognizer)
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(resigned), name: UIApplication.willResignActiveNotification, object: nil)
            center.addObserver(self, selector: #selector(activated), name: UIApplication.didBecomeActiveNotification, object: nil)
            // First mount is its own kind, so it never joins the foreground navigation samples.
            begin(.mount, origin: nil, start: CACurrentMediaTime())
        }

        /// A separate opt-in receipt on the existing display-link owner. Start
        /// at the initial actual visible modal, then arm after it disappears.
        func modalSnapshot(owner: String, target: String?) -> [String: Any] {
            ModalFirstLayoutProbe.snapshot(owner: owner, target: target, existing: modalFirstLayout, canStart: window == nil && link == nil, duration: Self.deadline) { modal in
                modalFirstLayout = modal
                let link = CADisplayLink(target: self, selector: #selector(frame(_:)))
                link.add(to: .main, forMode: .common)
                self.link = link
            }
        }

        func invalidateModal(owner: String) {
            guard modalFirstLayout?.owner == owner else { return }; link?.invalidate(); link = nil; modalFirstLayout = nil
        }

        func recordWriter(_ ordinal: Int, stage: ResponsivenessWriterStage, at time: TimeInterval) {
            guard ordinal == sequence else { return }
            pending?.writer[stage] = time
        }

        /// The write starts with the touch, so its commit can contend with the navigation that follows release.
        private func press(at time: TimeInterval, fromEdge: Bool) {
            guard pending == nil, let window else { return }
            // Before the first content there is no origin. Later, scrolling can move the origin's own row off screen.
            let displayed = ResponsivenessProbe(window: window).displayed { _ in true }.first?.screen
            guard let origin = displayed ?? lastScreen else { return }
            begin(.press, origin: origin, start: time, writesAtRelease: fromEdge)
        }

        private func release(_ gesture: ResponsivenessGesture?, at time: TimeInterval) {
            guard pending?.kind == .press, pending?.release == nil else { return }
            guard let gesture else { return finish(nil) }
            pending?.kind = gesture == .swipe ? .swipe : .press
            pending?.release = time
            if pending?.writesAtRelease == true {
                requestWriter?(sequence)
            }
        }

        @objc private func resigned() {
            guard let window, pending == nil else { return }
            let probe = ResponsivenessProbe(window: window)
            shown = probe.displayed { _ in true }.first.map {
                Content(view: $0.view, screen: $0.screen, fingerprint: probe.fingerprint($0.view))
            }
        }

        @objc private func activated() {
            guard let shown, pending == nil else { return }
            self.shown = nil
            begin(.resume, origin: shown.screen, start: CACurrentMediaTime(), content: shown)
        }

        private func begin(_ kind: Kind, origin: ResponsivenessScreen?, start: TimeInterval, content: Content? = nil, writesAtRelease: Bool = false) {
            sequence += 1
            pending = Pending(kind: kind, origin: origin, start: start, release: kind == .press ? nil : start, content: content, previousFrame: start, writesAtRelease: writesAtRelease)
            if kind != .mount, !writesAtRelease {
                requestWriter?(sequence)
            }
            // No frame callback runs while the app is idle between actions.
            let link = CADisplayLink(target: self, selector: #selector(frame(_:)))
            link.add(to: .main, forMode: .common)
            self.link = link
        }

        @objc private func frame(_ link: CADisplayLink) {
            if let modalFirstLayout {
                if modalFirstLayout.sample(link) {
                    link.invalidate(); self.link = nil
                }; return
            }
            guard var current = pending, let window else { return finish(nil) }
            let probe = ResponsivenessProbe(window: window)
            let probeStart = CACurrentMediaTime()
            if current.usable == nil {
                current.longestFrameGap = max(current.longestFrameGap, link.timestamp - current.previousFrame)
            }
            current.previousFrame = link.timestamp
            let matches = probe.displayed { screen in
                current.kind == .resume ? screen == current.origin : screen != current.origin
            }
            if current.usable == nil {
                if current.presented == nil, !matches.isEmpty {
                    current.presented = link.targetTimestamp
                }
                if let match = matches.first(where: probe.isUsable) {
                    current.usable = link.targetTimestamp
                    if current.kind != .resume {
                        current.content = Content(view: match.view, screen: match.screen, fingerprint: probe.fingerprint(match.view))
                    }
                }
            }
            if let content = current.content {
                let state = continuity(of: content, in: matches, probe: probe)
                if state.rawValue > current.continuity.rawValue {
                    current.continuity = state
                }
            }
            let now = CACurrentMediaTime()
            current.longestProbe = max(current.longestProbe, now - probeStart)
            pending = current
            if isComplete(current, at: now) {
                finish(current)
            }
        }

        private func continuity(of content: Content, in matches: [ResponsivenessProbe.Match], probe: ResponsivenessProbe) -> Continuity {
            let same = matches.filter { $0.screen == content.screen }
            guard let match = same.first(where: { $0.view === content.view }) ?? same.first else { return .blank }
            if !same.contains(where: probe.isUsable) {
                return .covered
            }
            if probe.fingerprint(match.view) != content.fingerprint {
                return .changed
            }
            return match.view === content.view ? .retained : .replaced
        }

        private func isComplete(_ current: Pending, at now: TimeInterval) -> Bool {
            if current.kind != .mount, now - current.start > Self.deadline {
                return true
            }
            guard let usable = current.usable, current.release != nil else { return false }
            let written = current.writer[.settled] ?? current.writer[.failed]
            if current.kind != .mount, requestWriter != nil, written == nil {
                return false
            }
            // Keep watching after the later of content and commit: a write must not empty the screen.
            let hold = current.kind == .resume ? Self.resumeWindow : Self.settledWindow
            return now >= max(usable, written ?? usable) + hold
        }

        private func finish(_ current: Pending?) {
            link?.invalidate()
            link = nil
            pending = nil
            guard let current else { return }
            lastScreen = current.content?.screen ?? lastScreen
            let elapsed = { (time: TimeInterval) in ((time - current.start) * 10000).rounded() / 10 }
            var fields: [String: Any] = [
                "sequence": sequence, "kind": current.kind.rawValue,
                "from": current.origin?.rawValue ?? "none", "to": current.content?.screen.rawValue ?? "none",
                "outcome": current.usable == nil ? "timeout" : "usable", "continuity": current.continuity.name,
                "frameGapMs": (current.longestFrameGap * 10000).rounded() / 10,
                "probeMs": (current.longestProbe * 10000).rounded() / 10,
            ]
            fields["releaseMs"] = current.release.map(elapsed)
            fields["presentedMs"] = current.presented.map(elapsed)
            fields["usableMs"] = current.usable.map(elapsed)
            fields["writer"] = writerState(current, fields: &fields, elapsed: elapsed)
            guard let data = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]),
                  let receipt = String(data: data, encoding: .utf8) else { return }
            publish?(receipt)
        }

        /// A resume measures its whole display window; a press counts from release to its first usable content.
        private func writerState(_ current: Pending, fields: inout [String: Any], elapsed: (TimeInterval) -> Double) -> String {
            guard requestWriter != nil, current.kind != .mount else { return "off" }
            guard current.writer[.failed] == nil, let started = current.writer[.started],
                  let settled = current.writer[.settled], let usable = current.usable, let release = current.release else { return "failed" }
            fields["writerStartMs"] = elapsed(started)
            fields["writerEndMs"] = elapsed(settled)
            let end = current.kind == .resume ? current.start + Self.resumeWindow : usable
            let overlap = max(0, min(settled, end) - max(started, release))
            fields["overlapMs"] = (overlap * 10000).rounded() / 10
            return overlap > 0 ? "overlapped" : "missed"
        }
    }
#endif
