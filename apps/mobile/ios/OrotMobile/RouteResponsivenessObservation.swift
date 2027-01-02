#if OROT_TESTS
    import Foundation
    import QuartzCore
    import React
    import UIKit

    /// Connects the opted-in native observer to the synthetic JavaScript writer.
    @objc(OrotRouteResponsiveness)
    final class OrotRouteResponsiveness: RCTEventEmitter {
        private static var enabled: Bool {
            UserDefaults.standard.string(forKey: "OROT_TEST_ROUTE_RESPONSIVENESS") == "YES"
        }

        @objc override static func requiresMainQueueSetup() -> Bool {
            false
        }

        override func supportedEvents() -> [String]! {
            ["routeWriterRequested", "routeReceipt"]
        }

        @objc func arm() {
            guard Self.enabled else { return }
            let writes = UserDefaults.standard.string(forKey: "OROT_TEST_ROUTE_WRITER") == "YES"
            DispatchQueue.main.async { [weak self] in
                RouteResponsivenessObserver.shared.arm(requestWriter: writes ? { sequence in
                    self?.sendEvent(withName: "routeWriterRequested", body: ["sequence": sequence])
                } : nil, publish: { receipt in
                    self?.sendEvent(withName: "routeReceipt", body: ["receipt": receipt])
                })
            }
        }

        /// Stamp the mark when it reaches native code, before waiting for the main thread.
        @objc(recordWriter:stage:)
        func recordWriter(_ sequence: NSNumber, stage: String) {
            let time = CACurrentMediaTime()
            guard Self.enabled, let stage = ResponsivenessWriterStage(rawValue: stage) else { return }
            let ordinal = sequence.intValue
            DispatchQueue.main.async {
                RouteResponsivenessObserver.shared.recordWriter(ordinal, stage: stage, at: time)
            }
        }
    }

    /// One opted-in first-positive UIKit model-layout witness. No GPU paint claim. No labels, screen contents or layout writes.
    @MainActor
    final class ModalFirstLayoutProbe {
        enum Target: String {
            case deletion = "conversation-session-delete-preview"
            case review = "encounter-probe-tools-modal"
            var controls: [String] {
                self == .deletion ? ["conversation-session-delete-close", "conversation-session-delete-confirm"]
                    : ["encounter-probe-readback", "encounter-probe-close"]
            }
        }

        let target: Target
        let owner: String
        private weak var window: UIWindow?
        private weak var firstView: UIView?
        private weak var firstController: UIViewController?
        private var firstOrientation: Int?
        private var first: [String: Any]?
        private var rotated: [String: Any]?
        private var status = "waiting-hidden"
        private let deadline: CFTimeInterval

        init(target: Target, owner: String, window: UIWindow, deadline: CFTimeInterval) {
            self.target = target; self.owner = owner; self.window = window; self.deadline = deadline
        }

        static func snapshot(owner: String, target: String?, existing: ModalFirstLayoutProbe?, canStart: Bool,
                             duration: TimeInterval, start: (ModalFirstLayoutProbe) -> Void) -> [String: Any]
        {
            guard let target, let target = Target(rawValue: target) else { return [:] }
            if let existing {
                guard existing.owner == owner else {
                    let receipt: [String: Any] = ["status": "different-owner"]
                    return ["modalFirstLayout": receipt]
                }
                return ["modalFirstLayout": existing.receipt]
            }
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).filter { $0.isKeyWindow && !$0.isHidden && $0.alpha > 0.01 }
            guard canStart, windows.count == 1, let window = windows.first else { return ["modalFirstLayout": ["status": "unavailable"]] }
            let initial = visible(target.rawValue, in: window, window: window)
            guard initial.count <= 1 else { return ["modalFirstLayout": ["status": "ambiguous"]] }
            guard initial.count == 1 else { return ["modalFirstLayout": ["status": "waiting-initial-visible"]] }
            let modal = ModalFirstLayoutProbe(target: target, owner: owner, window: window, deadline: CACurrentMediaTime() + duration)
            start(modal)
            return ["modalFirstLayout": modal.receipt]
        }

        var receipt: [String: Any] {
            ["target": target.rawValue, "status": status, "first": first as Any? ?? NSNull(),
             "rotated": rotated as Any? ?? NSNull()]
        }

        static func visible(_ id: String, in root: UIView, window: UIWindow) -> [UIView] {
            var stack = [root], matches: [UIView] = []
            while let view = stack.popLast() {
                guard !view.isHidden, view.alpha > 0.01, view === window || view.window === window else { continue }
                if view.accessibilityIdentifier == id, !ResponsivenessProbe(window: window).visibleRect(view).isEmpty {
                    matches.append(view)
                }
                stack.append(contentsOf: view.subviews)
            }
            return matches
        }

        func sample(_ link: CADisplayLink) -> Bool {
            guard let window, window.isKeyWindow, !window.isHidden, window.alpha > 0.01 else { status = "lost-window"; return true }
            guard link.timestamp < deadline else { status = "deadline"; return true }
            let matches = Self.visible(target.rawValue, in: window, window: window)
            if status == "waiting-hidden" {
                guard matches.count <= 1 else { status = "ambiguous"; return true }
                if matches.isEmpty {
                    status = "armed"
                }
                return false
            }
            if matches.isEmpty {
                if first != nil {
                    status = "closed-before-rotation"; return true
                }; return false
            }
            guard matches.count == 1, let view = matches.first else { status = "ambiguous"; return true }
            var responder: UIResponder? = view
            while let value = responder, !(value is UIViewController) {
                responder = value.next
            }
            guard let controller = responder as? UIViewController, let content = controller.viewIfLoaded,
                  controller.presentingViewController != nil, content.window === window,
                  let orientation = window.windowScene?.effectiveGeometry.interfaceOrientation.rawValue
            else { status = "unavailable-local-owner"; return true }
            if first != nil {
                guard firstView === view, firstController === controller else { status = "lost-modal-owner"; return true }
                guard orientation != firstOrientation else { return false }
            }
            let rect = { (value: CGRect) in NavigationGeometryTestObservation.finiteRect(value) }
            var controls: [String: Any] = [:]
            for id in target.controls {
                let found = Self.visible(id, in: view, window: window)
                controls[id] = [
                    "count": found.count,
                    "frame": found.count == 1 ? rect(found[0].convert(found[0].bounds, to: window)) as Any : NSNull(),
                    "visibleFrame": found.count == 1 ? rect(ResponsivenessProbe(window: window).visibleRect(found[0])) as Any : NSNull(),
                ]
            }
            let reading: [String: Any] = ["targetTimestamp": link.targetTimestamp, "orientation": orientation, "root": rect(view.convert(view.bounds, to: window)), "safe": rect(content.convert(content.safeAreaLayoutGuide.layoutFrame, to: window)), "controls": controls, "presentationOpacity": view.layer.presentation().map { Double($0.opacity) } as Any? ?? NSNull()]
            if first == nil {
                first = reading; firstView = view; firstController = controller; firstOrientation = orientation; status = "first"; return false
            }
            rotated = reading; status = "complete"; return true
        }
    }
#endif
