import Foundation
import React
import UIKit

extension OrotCanonicalEncounterStore: ConversationMaterialReading {}

/// An empty placeholder is safe for activity discovery. Only a concrete
/// destination may request the checked answer after presentation completes.
@MainActor
final class ConversationMaterialItem: NSObject, UIActivityItemSource {
    let grant: ConversationMaterialGrant
    let ownsPresentation: (UIActivityViewController) -> Bool

    init(grant: ConversationMaterialGrant, ownsPresentation: @escaping (UIActivityViewController) -> Bool) {
        self.grant = grant
        self.ownsPresentation = ownsPresentation
    }

    nonisolated func activityViewControllerPlaceholderItem(_: UIActivityViewController) -> Any {
        "" as NSString
    }

    nonisolated func activityViewController(
        _ activity: UIActivityViewController,
        itemForActivityType type: UIActivity.ActivityType?,
    ) -> Any? {
        guard Thread.isMainThread, type != nil else { return nil }
        return MainActor.assumeIsolated {
            var result: NSString?
            let accepted = grant.deliver(current: { self.ownsPresentation(activity) }) { answer in
                result = answer as NSString
            }
            return accepted ? result : nil
        }
    }
}

@MainActor
private final class ConversationMaterialPresentation {
    let token = UUID().uuidString.lowercased()
    let grant: ConversationMaterialGrant
    private let anchor: WindowPresentationAnchor
    private let sourceCurrent: (UIActivityViewController?) -> Bool
    private let uncovered: () -> Bool
    private weak var chooser: UIActivityViewController?
    private var resolve: RCTPromiseResolveBlock?
    private var observers: [NSObjectProtocol] = []
    var onRetire: (() -> Void)?

    init?(selection: ConversationMaterialSelection, store: OrotCanonicalEncounterStore) {
        let scene = DailyReportPresentationReadiness()
        let receipt = scene.sample()
        guard receipt["status"] == "ready",
              let view = WindowPresentationAnchor.strictlyVisibleView(selection.anchor),
              let anchor = WindowPresentationAnchor.resolve(from: view, sourceRect: view.bounds)
        else { return nil }
        let current = { [weak view] (activity: UIActivityViewController?) in
            guard let view, scene.sample() == receipt,
                  (UIApplication.shared.delegate as? AppDelegate)?.window === anchor.window
            else { return false }
            if let window = view.window {
                return window === anchor.window &&
                    WindowPresentationAnchor.strictlyVisibleView(selection.anchor) === view &&
                    view.convert(view.bounds, to: window).intersects(window.bounds)
            }
            // UIKit may remove its presenter on full-screen adaptation. Only
            // the confirmed chooser's own intact, retained subtree can qualify.
            guard let activity, activity.presentationController?.shouldRemovePresentersView == true,
                  let root = activity.presentingViewController?.viewIfLoaded, root.window == nil,
                  WindowPresentationAnchor.strictlyVisibleView(selection.anchor, in: [root]) === view
            else { return false }
            return view.convert(view.bounds, to: root).intersects(root.bounds)
        }
        // Before presentation a retained screen under a different route must
        // fail. Once open, the chooser itself legitimately covers the row.
        let visible = { [weak view] in
            guard let view, current(nil), anchor.isCurrent else { return false }
            let rect = view.convert(view.bounds, to: anchor.window).intersection(anchor.window.bounds)
            guard !rect.isEmpty,
                  let hit = anchor.window.hitTest(CGPoint(x: rect.midX, y: rect.midY), with: nil)
            else { return false }
            return hit.isDescendant(of: view)
        }
        guard let grant = ConversationMaterialGrant(selection: selection, store: store, current: visible) else { return nil }
        self.anchor = anchor
        self.grant = grant
        sourceCurrent = current
        uncovered = visible
        // A scene that disappears and returns does not revive an old offer.
        observers = scene.observe(.default) { [weak self] event in
            if event != "daily-report-scene" {
                MainActor.assumeIsolated {
                    self?.grant.retire()
                    self?.onRetire?()
                }
            }
        }
    }

    private func owns(_ activity: UIActivityViewController) -> Bool {
        chooser === activity && !activity.isBeingDismissed &&
            anchor.presentationRelationshipMatches(activity) && anchor.presentedControllerSharesWindow(activity) &&
            sourceCurrent(activity)
    }

    func start(
        digest: String, resolve: @escaping RCTPromiseResolveBlock,
        finish: @escaping (String) -> Void,
    ) {
        guard self.resolve == nil else { return resolve("unavailable") }
        self.resolve = resolve
        let source = ConversationMaterialItem(grant: grant) { [weak self] activity in
            self?.owns(activity) == true
        }
        let presentation = ActivityPresentation(items: [source])
        let activity = presentation.controller
        chooser = activity
        activity.completionWithItemsHandler = { [weak self] _, completed, _, error in
            guard let self else { return }
            if error != nil || (completed && !grant.delivered) {
                finish("unavailable")
            } else {
                finish(completed ? "completed" : "cancelled")
            }
        }
        let requested = grant.present(approvedDigest: digest, current: uncovered) {
            self.anchor.present(presentation) { [weak self, weak activity] confirmed in
                guard let self, let activity, confirmed, owns(activity), grant.confirmPresentation() else {
                    return finish("unavailable")
                }
            }
        }
        if !requested {
            finish("unavailable")
        }
    }

    func end(_ status: String, dismiss: Bool) {
        grant.retire()
        onRetire = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        chooser?.completionWithItemsHandler = nil
        if dismiss, let chooser, anchor.presentationRelationshipMatches(chooser) {
            chooser.dismiss(animated: true)
        }
        let completion = resolve
        resolve = nil
        completion?(status)
    }
}

/// One operation per React runtime. An old token can neither replace nor
/// cancel a newer presentation, including during a delayed UIKit callback.
@objc(OrotConversationMaterialShare)
final class ConversationMaterialShareModule: RCTEventEmitter {
    @MainActor private var operation: ConversationMaterialPresentation?
    @MainActor private var invalidated = false

    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override var methodQueue: DispatchQueue! {
        DispatchQueue.main
    }

    override func supportedEvents() -> [String]! {
        []
    }

    @objc(prepare:resolver:rejecter:)
    func prepare(_ fields: [String: Any], resolver resolve: RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock) {
        MainActor.assumeIsolated {
            guard !invalidated, operation == nil,
                  let selection = ConversationMaterialSelection.decode(fields),
                  let moduleRegistry, let store = OrotCanonicalEncounterStore(moduleRegistry: moduleRegistry),
                  let request = ConversationMaterialPresentation(selection: selection, store: store)
            else { return resolve(nil) }
            operation = request
            let token = request.token
            request.onRetire = { [weak self] in
                self?.finish(token, status: "cancelled", dismiss: true)
            }
            resolve(token)
        }
    }

    @objc(present:digest:resolver:rejecter:)
    func present(
        _ token: String, digest: String,
        resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock,
    ) {
        MainActor.assumeIsolated {
            guard let operation, operation.token == token else { return resolve("unavailable") }
            operation.start(digest: digest, resolve: resolve) { [weak self] status in
                self?.finish(token, status: status, dismiss: status == "unavailable")
            }
        }
    }

    @MainActor
    private func finish(_ token: String, status: String, dismiss: Bool) {
        guard let request = operation, request.token == token else { return }
        operation = nil
        request.end(status, dismiss: dismiss)
    }

    @objc(retire:)
    func retire(_ token: String) {
        MainActor.assumeIsolated { finish(token, status: "cancelled", dismiss: true) }
    }

    override func invalidate() {
        MainActor.assumeIsolated {
            invalidated = true
            if let operation {
                finish(operation.token, status: "cancelled", dismiss: true)
            }
        }
        super.invalidate()
    }
}
