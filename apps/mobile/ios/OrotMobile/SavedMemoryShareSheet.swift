import UIKit

/// Only a selection ticket, not its text, survives between the two UIKit
/// calls. The activity owns a lazy item source, never an eager file or URL.
@MainActor
final class SavedMemoryShareSheet: NSObject, UIActivityItemSource {
    let ticket: String
    private let attachment: SavedMemoryShareAnchor
    private let lifetime: SavedMemoryShareLifetime
    private let read: SavedMemoryShareAccess.Read
    private var access: SavedMemoryShareAccess?
    private var anchor: WindowPresentationAnchor?
    private weak var activity: UIActivityViewController?
    private var completion: ((String) -> Void)?

    var awaitingPresentation: Bool {
        access == nil && completion == nil
    }

    private var ownsPresentation: Bool {
        guard let anchor, let activity, !activity.isBeingDismissed else { return false }
        return anchor.presentationRelationshipMatches(activity) && anchor.presentedControllerSharesWindow(activity)
    }

    init(ticket: String, attachment: SavedMemoryShareAnchor, lifetime: SavedMemoryShareLifetime,
         read: @escaping SavedMemoryShareAccess.Read)
    {
        self.ticket = ticket
        self.attachment = attachment
        self.lifetime = lifetime
        self.read = read
    }

    func present(digest: String, completion: @escaping (String) -> Void) {
        guard awaitingPresentation else {
            completion("unavailable")
            return
        }
        self.completion = completion
        let access = SavedMemoryShareAccess(
            lifetime: lifetime, token: ticket, digest: digest,
            current: { [weak self] in
                guard let self, attachment.isAttached else { return false }
                // Before UIKit confirms, the relationship does not exist yet.
                return self.access?.isPresented != true || ownsPresentation
            }, read: read,
        )
        // Access itself declines a request that re-enters its primary read.
        self.access = access
        let presentation = ActivityPresentation(items: [self])
        let controller = presentation.controller
        activity = controller
        controller.completionWithItemsHandler = { [weak self] _, completed, _, error in
            guard let self else { return }
            let result = completed ? (access.delivered ? "completed" : "unavailable") : "cancelled"
            finish(error == nil ? result : "unavailable")
        }
        guard let anchor = attachment.anchor(), anchor.apply(to: presentation) != false else {
            retire()
            return
        }
        self.anchor = anchor
        // Do not dispatch or await between the native read fence and present.
        guard access.present({
            guard anchor.isCurrent else { return false }
            anchor.present(presentation) { [weak self] presented in
                // A finished attempt or a repeated completion changes nothing.
                guard let self, self.completion != nil, !access.isPresented else { return }
                // Only UIKit's successful completion for this controller, still
                // owned by the attached row, promotes the attempt to presented.
                guard presented, ownsPresentation, attachment.isAttached, access.confirmPresentation() else {
                    retire()
                    return
                }
            }
            return true
        }) else {
            retire()
            return
        }
    }

    nonisolated func activityViewControllerPlaceholderItem(_: UIActivityViewController) -> Any {
        // UIKit can ask for the type and build previews before a destination
        // has been selected. No private material belongs in the placeholder.
        ""
    }

    nonisolated func activityViewController(_ controller: UIActivityViewController,
                                            itemForActivityType type: UIActivity.ActivityType?) -> Any?
    {
        guard type != nil, Thread.isMainThread else { return nil }
        return MainActor.assumeIsolated { selectedItem(for: controller) }
    }

    private func selectedItem(for controller: UIActivityViewController) -> String? {
        // UIKit can probe even a concrete activity such as Copy before the
        // chooser is visible. Decline discovery without retiring this tap.
        guard controller === activity, let access, access.isPresented else { return nil }
        guard let value = access.item() else {
            // A re-entrant request leaves the attempt presented; a failed
            // revalidation has already retired it and ended the ticket.
            if !access.isPresented {
                DispatchQueue.main.async { [weak self] in self?.retire() }
            }
            return nil
        }
        return value
    }

    func retire() {
        access?.retire()
        lifetime.end(ticket)
        if let activity, anchor?.presentationRelationshipMatches(activity) == true {
            activity.completionWithItemsHandler = nil
            activity.dismiss(animated: false)
        }
        finish("unavailable")
    }

    private func finish(_ status: String) {
        lifetime.end(ticket)
        activity?.completionWithItemsHandler = nil
        activity = nil
        attachment.removeFromSuperview()
        anchor = nil
        let notify = completion
        completion = nil
        notify?(status)
    }
}
