import Foundation
import React
import UIKit

/// One share sheet for protected temporary export files.
struct ProtectedExportShareRequest {
    let files: [URL]
    /// Prefix of the bridge error codes, such as `RECORDING_EXPORT`.
    let errorPrefix: String
    /// `accessibilityIdentifier` (React Native `testID`) of the pressed button; popovers on
    /// iPad and Duo attach to it, and a missing view falls back to the key window.
    let anchorIdentifier: String?
    let simulateCancellationAfterPresentation: Bool
    /// Removes the temporary files; returns false after it has rejected the promise itself.
    let cleanup: () -> Bool
    /// Owned routes may bind an exact anchor and live authorization before staging.
    var ownedAnchor: (@MainActor () -> WindowPresentationAnchor?)? = nil
}

/// Presents the iOS share sheet for recording and meal photo exports and removes the temporary
/// copies exactly once after dismissal, failure, or an unavailable presentation.
enum ProtectedExportShare {
    static func present(
        _ request: ProtectedExportShareRequest,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock,
    ) {
        let prefix = request.errorPrefix
        let simulateCancellationAfterPresentation = request.simulateCancellationAfterPresentation
        DispatchQueue.main.async {
            let lifecycle = RecordingExportPresentationLifecycle(cleanup: request.cleanup)
            #if OROT_TESTS
                TestLifecycleObservation.record("export-presentation-enqueued", fields: ["syntheticCancellation": simulateCancellationAfterPresentation])
            #endif
            // The bridge has no invoking UIView; the pressed button is found by its identifier, else the single foreground key window.
            let admittedAnchor = if let owned = request.ownedAnchor {
                owned()
            } else {
                anchor(for: request.anchorIdentifier)
            }
            guard let anchor = admittedAnchor else {
                guard lifecycle.finishIfNeeded() else { return }
                reject("\(prefix)_UNAVAILABLE", "The iOS share sheet is unavailable.", nil)
                return
            }
            // Only this typed, explicitly automatic phone workflow delegates activity configuration to UIKit.
            let presentation = ActivityPresentation(items: request.files)
            let activity = presentation.controller
            // UIKit distinguishes a user cancel from an activity failure; always remove the temporary copy after dismissal.
            let completeExport: (Bool, Error?) -> Void = { completed, error in
                #if OROT_TESTS
                    TestLifecycleObservation.record("export-completion", fields: ["completed": completed, "hasError": error != nil])
                #endif
                guard lifecycle.finishIfNeeded() else { return }
                if let error {
                    reject("\(prefix)_FAILED", "The selected export activity failed.", error as NSError)
                    return
                }
                // React Native forwards this promise value as-is; the JavaScript bridge expects a status string.
                resolve(completed ? "completed" : "cancelled")
            }
            activity.completionWithItemsHandler = { _, completed, _, error in
                completeExport(completed, error)
            }
            let popoverConfiguration = anchor.apply(to: presentation)
            guard anchor.isCurrent, popoverConfiguration != false,
                  request.ownedAnchor.map({ $0() != nil }) != false
            else {
                guard lifecycle.finishIfNeeded() else { return }
                reject("\(prefix)_UNAVAILABLE", "The iOS share sheet is unavailable.", nil)
                return
            }
            #if OROT_TESTS
                TestLifecycleObservation.record(
                    "export-presentation-anchor",
                    fields: anchor.testObservation(
                        popoverAvailable: activity.popoverPresentationController != nil,
                        popoverConfigured: popoverConfiguration == true,
                        systemManagedPhoneActivity: presentation.usesSystemManagedPhonePolicy(in: anchor.window),
                        requestedActivityStyle: presentation.requestedStyle.rawValue,
                        activityIdiom: activity.traitCollection.userInterfaceIdiom.rawValue,
                    ),
                )
            #endif
            #if OROT_TESTS
                TestLifecycleObservation.record("export-present-called")
            #endif
            if let reprove = request.ownedAnchor, reprove() == nil {
                guard lifecycle.finishIfNeeded() else { return }
                reject("\(prefix)_UNAVAILABLE", "The export owner is no longer available.", nil)
                return
            }
            anchor.present(presentation, animated: true) { didPresent in
                let disposition = lifecycle.completePresentation(
                    didPresent: didPresent,
                    controllerIsLive: activity.presentingViewController != nil || activity.viewIfLoaded?.window != nil,
                    rejectUnavailable: {
                        reject("\(prefix)_UNAVAILABLE", "The iOS share sheet could not be presented.", nil)
                    },
                )
                #if OROT_TESTS
                    TestLifecycleObservation.record(
                        "export-presentation-completion",
                        fields: [
                            "presentationDisposition": disposition.rawValue,
                            "presentationRelationshipMatches": anchor.presentationRelationshipMatches(activity),
                            "presentedControllerSharesWindow": anchor.presentedControllerSharesWindow(activity),
                        ],
                    )
                #endif
                if disposition == .liveButUnverified {
                    #if OROT_TESTS
                        TestLifecycleObservation.record("export-presentation-unverified-retained")
                    #endif
                    return
                }
                guard disposition == .confirmed else { return }
                if simulateCancellationAfterPresentation {
                    #if OROT_TESTS
                        TestLifecycleObservation.record("export-synthetic-cancel-scheduled")
                    #endif
                    DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(1)) {
                        #if OROT_TESTS
                            TestLifecycleObservation.record("export-synthetic-cancel-executed")
                        #endif
                        // Programmatic dismissal is synthetic, so pass its cancelled result through the app's cleanup and bridge path explicitly.
                        activity.completionWithItemsHandler = nil
                        activity.dismiss(animated: true) {
                            #if OROT_TESTS
                                TestLifecycleObservation.record("export-synthetic-dismiss-completion")
                            #endif
                            completeExport(false, nil)
                        }
                    }
                }
            }
        }
    }

    /// Capture only the exact owned source. Do not select another scene if it retires.
    @MainActor
    static func ownedAnchor(
        for identifier: String?,
        current: @escaping @MainActor () -> Bool,
    ) -> (@MainActor () -> WindowPresentationAnchor?)? {
        guard let identifier, current(), let view = strictlyVisibleView(identifier),
              let anchor = WindowPresentationAnchor.resolve(from: view, sourceRect: view.bounds)
        else { return nil }
        return { [weak view] in
            guard current(), let view, strictlyVisibleView(identifier) === view, anchor.isCurrent else { return nil }
            return anchor
        }
    }

    @MainActor
    private static func strictlyVisibleView(_ identifier: String) -> UIView? {
        var pending: [UIView] = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .flatMap(\.windows)
            .filter { $0.isKeyWindow }
        var match: UIView?
        while let view = pending.popLast() {
            // A covered retained route may keep the exact native child mounted.
            guard !view.isHidden, view.alpha > 0 else { continue }
            if view.accessibilityIdentifier == identifier, !view.bounds.isEmpty {
                guard match == nil else { return nil }
                match = view
            }
            pending.append(contentsOf: view.subviews)
        }
        return match
    }

    /// The pressed button when it is visible in a foreground key window, else the key window itself.
    @MainActor
    private static func anchor(for identifier: String?) -> WindowPresentationAnchor? {
        if let identifier, let view = visibleView(identifier),
           let anchor = WindowPresentationAnchor.resolve(from: view, sourceRect: view.bounds)
        {
            return anchor
        }
        return WindowPresentationAnchor.resolve()
    }

    @MainActor
    private static func visibleView(_ identifier: String) -> UIView? {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }
            .flatMap(\.windows)
            .filter { $0.isKeyWindow && !$0.isHidden }
        var pending: [UIView] = windows
        while !pending.isEmpty {
            let view = pending.removeLast()
            if view.accessibilityIdentifier == identifier, !view.isHidden, view.alpha > 0, view.bounds.width > 0 {
                return view
            }
            pending.append(contentsOf: view.subviews)
        }
        return nil
    }
}
