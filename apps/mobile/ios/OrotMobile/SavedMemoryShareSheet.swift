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
        access == nil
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
        guard access == nil else {
            completion("unavailable")
            return
        }
        self.completion = completion
        let access = SavedMemoryShareAccess(
            lifetime: lifetime, token: ticket, digest: digest,
            current: { [weak attachment] in attachment?.isAttached == true }, read: read,
        )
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
                if !presented {
                    self?.retire()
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
        guard controller === activity else { return nil }
        guard let anchor, anchor.presentationRelationshipMatches(controller),
              anchor.presentedControllerSharesWindow(controller), !controller.isBeingDismissed,
              let value = access?.item()
        else {
            lifetime.end(ticket)
            DispatchQueue.main.async { [weak self] in self?.retire() }
            return nil
        }
        return value
    }

    func retire() {
        lifetime.end(ticket)
        if let activity, anchor?.presentationRelationshipMatches(activity) == true {
            activity.completionWithItemsHandler = nil
            activity.dismiss(animated: false)
        }
        finish("unavailable")
    }

    private func finish(_ status: String) {
        lifetime.end(ticket)
        attachment.removeFromSuperview()
        anchor = nil
        let notify = completion
        completion = nil
        notify?(status)
    }
}
