import UIKit
import UniformTypeIdentifiers

/// Retain per presentation after the owning sheet dismisses. Selection stages
/// a local receipt only. Recipient support and consent are checked on send.
@MainActor
final class ConversationFilePicker: NSObject, UIDocumentPickerDelegate {
    enum Outcome {
        case selected(ConversationFileDraft.Receipt)
        case cancelled
        case rejected(ConversationFileValidation.Failure)
    }

    private let draft: ConversationFileDraft
    private let id: UUID
    private var completion: ((Outcome) -> Void)?
    private var reading = false
    let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.pdf, .plainText], asCopy: false)

    init?(draft: ConversationFileDraft, completion: @escaping (Outcome) -> Void) {
        guard let id = draft.begin() else { return nil }
        self.draft = draft
        self.id = id
        self.completion = completion
        super.init()
        controller.allowsMultipleSelection = false
        controller.delegate = self
    }

    deinit { draft.cancel(id) }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard controller === self.controller else { return }
        cancel()
    }

    func cancel() {
        guard completion != nil else { return }
        draft.cancel(id)
        draft.remove(id)
        finish(.cancelled)
    }

    private func finish(_ outcome: Outcome) {
        let callback = completion
        completion = nil
        callback?(outcome)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard controller === self.controller, !reading, completion != nil else { return }
        // Settle with cancellation if the owning draft was invalidated or cancelled before selection arrived.
        guard draft.isPending(id) else {
            cancel()
            return
        }
        guard urls.count == 1, let url = urls.first,
              let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
        else {
            draft.cancel(id)
            finish(.rejected(.unsupportedType))
            return
        }
        reading = true
        DispatchQueue.global(qos: .userInitiated).async { [weak self, draft, id] in
            let scope = ConversationLocalFile(url: url) { draft.isPending(id) }
            let result: Outcome
            do {
                result = try .selected(draft.stage(id, extension: url.pathExtension, mediaType: mime, scope: scope))
            } catch {
                result = .rejected(error as? ConversationFileValidation.Failure ?? .unavailable)
            }
            DispatchQueue.main.async { [weak self] in
                guard let self else { draft.remove(id); return }
                if case let .selected(receipt) = result, draft.receipt != receipt {
                    finish(.cancelled)
                } else {
                    finish(result)
                }
            }
        }
    }
}
