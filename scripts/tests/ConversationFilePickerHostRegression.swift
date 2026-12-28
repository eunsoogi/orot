import Foundation
import UIKit

/// Mac Catalyst host regression for the shipping ConversationFilePicker delegate lifecycle.
@MainActor
@main
enum ConversationFilePickerHostRegression {
    static func main() throws {
        try checkCancelLifecycle()
        try checkStaleDraftSettlesCancelled()
        try checkUnsupportedTypeAndMultipleSelection()
        try checkSyntheticFileSelectionAndRemoval()
        try checkInvalidContentRejected()
        try checkProtectionNotificationCancelsOnlyRegisteredRead()
        try checkOriginalSurvivesUnreadableText()
        print("Conversation file picker host regression passed")
    }

    private static func checkOriginalSurvivesUnreadableText() throws {
        func original(_ text: String, _ extracted: ConversationFilePayload.Extracted) throws -> [String: Any] {
            try ConversationFilePayload.original(
                Data(text.utf8), mediaType: "text/plain", contentHash: "synthetic", extracted: extracted,
            )
        }
        let note = "Synthetic note"
        let read = try MedicalDocumentTextExtractor.extract(data: Data(note.utf8), fileExtension: "txt")
        let full = try original(note, .success(read))
        precondition((full["sections"] as? [[String: Any]])?.first?["text"] as? String == note)
        precondition(full["utf8Text"] as? String == note)

        // The original goes without text to show; a model that needs the text gets no file.
        let unreadable = ConversationFilePayload.Extracted.failure(MedicalDocumentExtractionFailure.emptyDocument)
        let kept = try original(note, unreadable)
        precondition(kept["sections"] == nil)
        precondition(kept["base64"] as? String == Data(note.utf8).base64EncodedString())
        precondition((try? ConversationFilePayload.text(unreadable)) == nil)

        // A cancelled read hands over nothing, not even the original.
        precondition((try? original(note, .failure(CancellationError()))) == nil)
    }

    private static func checkProtectionNotificationCancelsOnlyRegisteredRead() throws {
        let center = NotificationCenter()
        let notice = UIApplication.protectedDataWillBecomeUnavailableNotification
        let finished = MedicalDocumentReadCancellation()
        let retired = ConversationLocalFileRead.observeProtectionLoss(in: center, for: finished)
        center.removeObserver(retired)

        let pending = MedicalDocumentReadCancellation()
        let live = ConversationLocalFileRead.observeProtectionLoss(in: center, for: pending)
        let posted = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            precondition(!Thread.isMainThread)
            center.post(name: notice, object: nil)
            posted.signal()
        }
        precondition(posted.wait(timeout: .now() + 5) == .success)
        center.removeObserver(live)

        do {
            try pending.check()
            preconditionFailure("Expected the in-flight read to be cancelled from the posting thread")
        } catch is CancellationError {
            // Expected: cancellation is scoped to the observer's receipt.
        }
        try finished.check()

        let next = MedicalDocumentReadCancellation()
        let newObserver = ConversationLocalFileRead.observeProtectionLoss(in: center, for: next)
        defer { center.removeObserver(newObserver) }
        try next.check()
    }

    private static func checkCancelLifecycle() throws {
        let draft = ConversationFileDraft(maximumBytes: 1024)!
        var outcomes = [ConversationFilePicker.Outcome]()
        let picker = ConversationFilePicker(draft: draft) { outcomes.append($0) }!
        precondition(picker.controller.allowsMultipleSelection == false)
        precondition(picker.controller.delegate === picker)
        precondition(draft.blocksTextOnlySend)
        // A second picker cannot attach while the same draft already has a pending selection.
        precondition(ConversationFilePicker(draft: draft) { _ in } == nil)

        picker.documentPickerWasCancelled(picker.controller)
        picker.documentPickerWasCancelled(picker.controller)
        picker.cancel()
        precondition(outcomes.count == 1)
        if case .cancelled = outcomes[0] {
            // Expected single cancellation outcome.
        } else {
            preconditionFailure("Expected .cancelled outcome")
        }
        precondition(!draft.blocksTextOnlySend)
        precondition(draft.receipt == nil)
    }

    private static func checkStaleDraftSettlesCancelled() throws {
        let draft = ConversationFileDraft(maximumBytes: 1024)!
        var outcomes = [ConversationFilePicker.Outcome]()
        let picker = ConversationFilePicker(draft: draft) { outcomes.append($0) }!
        draft.invalidate()

        let url = URL(fileURLWithPath: "/nonexistent/sample.txt")
        picker.documentPicker(picker.controller, didPickDocumentsAt: [url])
        picker.documentPicker(picker.controller, didPickDocumentsAt: [url])
        precondition(outcomes.count == 1)
        if case .cancelled = outcomes[0] {
            // Expected cancellation when the owning draft was already invalidated.
        } else {
            preconditionFailure("Expected .cancelled after draft invalidation")
        }
        precondition(draft.receipt == nil)
    }

    private static func checkUnsupportedTypeAndMultipleSelection() throws {
        let firstDraft = ConversationFileDraft(maximumBytes: 1024)!
        var firstOutcomes = [ConversationFilePicker.Outcome]()
        let firstPicker = ConversationFilePicker(draft: firstDraft) { firstOutcomes.append($0) }!
        firstPicker.documentPicker(
            firstPicker.controller,
            didPickDocumentsAt: [URL(fileURLWithPath: "/nonexistent/script.sh")],
        )
        precondition(firstOutcomes.count == 1)
        if case .rejected(.unsupportedType) = firstOutcomes[0] {
            // Expected unsupported extension rejection.
        } else {
            preconditionFailure("Expected .rejected(.unsupportedType) for unsupported extension")
        }
        precondition(!firstDraft.blocksTextOnlySend)

        let secondDraft = ConversationFileDraft(maximumBytes: 1024)!
        var secondOutcomes = [ConversationFilePicker.Outcome]()
        let secondPicker = ConversationFilePicker(draft: secondDraft) { secondOutcomes.append($0) }!
        secondPicker.documentPicker(
            secondPicker.controller,
            didPickDocumentsAt: [
                URL(fileURLWithPath: "/nonexistent/a.txt"),
                URL(fileURLWithPath: "/nonexistent/b.txt"),
            ],
        )
        precondition(secondOutcomes.count == 1)
        if case .rejected(.unsupportedType) = secondOutcomes[0] {
            // Expected multi-selection rejection.
        } else {
            preconditionFailure("Expected .rejected(.unsupportedType) for multiple URLs")
        }
        precondition(!secondDraft.blocksTextOnlySend)
    }

    private static func waitForOutcome(_ outcomes: () -> [ConversationFilePicker.Outcome]) {
        let deadline = Date().addingTimeInterval(5)
        while outcomes().isEmpty, Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
        }
    }

    private static func checkSyntheticFileSelectionAndRemoval() throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().standardizedFileURL
            .appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let payload = Data("hello!".utf8)
        let substituted = Data("world?".utf8)
        let file = directory.appendingPathComponent("note.txt")
        try payload.write(to: file)

        let draft = ConversationFileDraft(maximumBytes: 1024)!
        var outcomes = [ConversationFilePicker.Outcome]()
        let picker = ConversationFilePicker(draft: draft) { outcomes.append($0) }!
        picker.documentPicker(picker.controller, didPickDocumentsAt: [file])
        waitForOutcome { outcomes }

        precondition(outcomes.count == 1)
        guard case let .selected(receipt, name) = outcomes[0] else {
            preconditionFailure("Expected .selected outcome for synthetic UTF-8 file")
        }
        precondition(name == "note.txt", "The picked file name reaches the saved turn")
        precondition(receipt.mediaType == "text/plain")
        precondition(receipt.byteCount == payload.count)
        precondition(draft.receipt == receipt)
        precondition(draft.blocksTextOnlySend)
        precondition(draft.matchesOriginal(receipt, bytes: payload))
        precondition(!draft.matchesOriginal(receipt, bytes: substituted))

        draft.remove(receipt.id)
        precondition(draft.receipt == nil)
        precondition(!draft.blocksTextOnlySend)
        precondition(!draft.matchesOriginal(receipt, bytes: payload))

        // Re-stage and verify one-time consumption decodes exact UTF-8 text and blocks reuse.
        var secondOutcomes = [ConversationFilePicker.Outcome]()
        let secondPicker = ConversationFilePicker(draft: draft) { secondOutcomes.append($0) }!
        secondPicker.documentPicker(secondPicker.controller, didPickDocumentsAt: [file])
        waitForOutcome { secondOutcomes }
        guard case let .selected(secondReceipt, _) = secondOutcomes.first else {
            preconditionFailure("Expected second .selected outcome for synthetic UTF-8 file")
        }
        guard let consumed = draft.consumeVerifiedOriginal(secondReceipt),
              String(data: consumed, encoding: .utf8) == "hello!"
        else {
            preconditionFailure("Expected verified UTF-8 text from one-time original consumption")
        }
        precondition(draft.consumeVerifiedOriginal(secondReceipt) == nil)
        precondition(draft.receipt == nil)
    }

    private static func checkInvalidContentRejected() throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().standardizedFileURL
            .appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("disguised.txt")
        try Data("%PDF-1.7".utf8).write(to: file)

        let draft = ConversationFileDraft(maximumBytes: 1024)!
        var outcomes = [ConversationFilePicker.Outcome]()
        let picker = ConversationFilePicker(draft: draft) { outcomes.append($0) }!
        picker.documentPicker(picker.controller, didPickDocumentsAt: [file])
        waitForOutcome { outcomes }

        precondition(outcomes.count == 1)
        if case .rejected(.invalidContent) = outcomes[0] {
            // Expected invalid content rejection for a PDF disguised as .txt.
        } else {
            preconditionFailure("Expected .rejected(.invalidContent) for disguised PDF")
        }
        precondition(!draft.blocksTextOnlySend)
        precondition(draft.receipt == nil)
    }
}
