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

/// One worker owns the staged file until PDFKit/Vision cooperatively settles.
/// A cancelled worker retains the slot but can never republish its contents.
@MainActor
final class ConversationLocalFileRead {
    private struct Running {
        let draftKey: String
        let receipt: UUID
        let cancellation: MedicalDocumentReadCancellation
        let worker: Task<MedicalDocumentExtraction, Error>
    }

    private var running: Running?
    var isBusy: Bool {
        running != nil
    }

    func cancel(draftKey: String? = nil, receipt: UUID? = nil) {
        guard let running,
              draftKey == nil || running.draftKey == draftKey,
              receipt == nil || running.receipt == receipt
        else { return }
        running.cancellation.cancel()
        running.worker.cancel()
    }

    static func observeProtectionLoss(
        in center: NotificationCenter,
        for cancellation: MedicalDocumentReadCancellation,
    ) -> NSObjectProtocol {
        // Delivery may occur on the posting thread. The callback owns only this read's cancellation token.
        center.addObserver(
            forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: nil,
        ) { _ in cancellation.cancel() }
    }

    func extract(_ data: Data, extension fileExtension: String, draftKey: String, receipt: UUID) async throws
        -> MedicalDocumentExtraction
    {
        guard running == nil else { throw CancellationError() }
        let cancellation = MedicalDocumentReadCancellation()
        let center = NotificationCenter.default
        let protectionObserver = Self.observeProtectionLoss(in: center, for: cancellation)
        defer { center.removeObserver(protectionObserver) }
        // Same limits as the common bounded evidence contract. These limit file preparation, not token admission.
        let worker = Task.detached(priority: .userInitiated) {
            try MedicalDocumentTextExtractor.extract(
                data: data, fileExtension: fileExtension,
                limits: .init(maximumPages: 8, maximumUTF8Bytes: 64 * 1024, cancellation: cancellation),
            )
        }
        running = Running(draftKey: draftKey, receipt: receipt, cancellation: cancellation, worker: worker)
        defer { running = nil }
        let result = await worker.result
        try cancellation.check()
        return try result.get()
    }
}
