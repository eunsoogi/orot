import CoreGraphics
import Foundation

/// Synthetic scope for ownership and read lifecycle checks.
private final class SyntheticSelection: ConversationFileScope {
    var events = [String]()
    var current = true
    var granted = true
    var failRead = false
    var retireDuringRead = false
    var retireOnEnd = false
    let bytes: Data

    init(_ bytes: Data) {
        self.bytes = bytes
    }

    var size: Int?
    var onRead: (() -> Void)?
    func selectedSize() -> Int {
        size ?? bytes.count
    }

    func begin() -> Bool {
        events.append("begin")
        return granted
    }

    func isCurrent() -> Bool {
        current
    }

    func readPrefix(upTo byteCount: Int) throws -> Data {
        precondition(events == ["begin"] && granted && current)
        events.append("read:\(byteCount)")
        onRead?()
        if failRead {
            throw CocoaError(.fileReadUnknown)
        }
        if retireDuringRead {
            current = false
        }
        return bytes.prefix(byteCount)
    }

    func end() {
        events.append("end")
        if retireOnEnd {
            current = false
        }
    }
}

@main
enum ConversationFileValidationHostRegression {
    private static func check(
        _ selection: SyntheticSelection,
        _ expected: ConversationFileValidation.Failure?,
        ext: String = "txt",
        mime: String = "text/plain",
        size: Int? = nil,
        limit: Int? = nil,
        events: [String]? = nil,
    ) throws {
        let count = size ?? selection.bytes.count
        selection.size = size
        do {
            let validated = try ConversationFileValidation.validate(
                fileExtension: ext, mediaType: mime,
                maximumBytes: limit ?? selection.bytes.count, scope: selection,
            )
            precondition(expected == nil && validated == selection.bytes)
        } catch let failure as ConversationFileValidation.Failure {
            precondition(expected == failure)
        }
        let trace = events ?? ["begin", "read:\(count + 1)", "end"]
        precondition(selection.events == trace)
    }

    static func main() throws {
        let text = Data("한글".utf8)
        try checkReplacement(text)
        if CommandLine.arguments.dropFirst() == ["--replacement-only"] {
            print("Passed: same-size substitution, draft replacement and late selection")
            return
        }
        try check(SyntheticSelection(text), nil, ext: "TXT", limit: 6)
        try check(SyntheticSelection(text), .unsupportedType, ext: "rtf", events: [])
        try check(SyntheticSelection(text), .unsupportedType, mime: "application/pdf", events: [])
        try check(SyntheticSelection(Data()), .invalidSize, events: [])
        try check(SyntheticSelection(text), .invalidSize, limit: 5, events: ["begin", "end"])
        try check(SyntheticSelection(text), .invalidSize, size: Int.max, limit: Int.max, events: ["begin", "end"])
        try check(SyntheticSelection(text), .invalidSize, size: 4)
        try check(SyntheticSelection(text), .invalidSize, size: 7, limit: 7)
        try check(SyntheticSelection(Data([0xC3, 0x28])), .invalidContent)
        try check(SyntheticSelection(Data([65, 0])), .invalidContent)
        try check(SyntheticSelection(Data("%PDF-1.7".utf8)), .invalidContent, ext: "pdf", mime: "application/pdf")
        try check(SyntheticSelection(Data("%PDF-1.7".utf8)), .invalidContent)

        let buffer = NSMutableData()
        let consumer = CGDataConsumer(data: buffer as CFMutableData)!
        var bounds = CGRect(x: 0, y: 0, width: 32, height: 32)
        let context = CGContext(consumer: consumer, mediaBox: &bounds, nil)!
        context.beginPDFPage(nil)
        context.fill(bounds)
        context.endPDFPage()
        context.closePDF()
        try check(SyntheticSelection(buffer as Data), nil, ext: "PDF", mime: "application/pdf")

        let denied = SyntheticSelection(text)
        denied.granted = false
        try check(denied, .unavailable, events: ["begin"])
        let stale = SyntheticSelection(text)
        stale.current = false
        try check(stale, .unavailable, events: [])
        let failed = SyntheticSelection(text)
        failed.failRead = true
        try check(failed, .unavailable)
        let replaced = SyntheticSelection(text)
        replaced.retireDuringRead = true
        try check(replaced, .unavailable)
        let retired = SyntheticSelection(text)
        retired.retireOnEnd = true
        try check(retired, .unavailable)
        try checkDraft(text, pdf: buffer as Data)
        try checkLocalFile(text)
        print("Conversation file validation, draft and local reads passed")
    }

    private static func checkReplacement(_ original: Data) throws {
        let other = Data("123456".utf8)
        precondition(original.count == other.count && original != other)
        let old = ConversationFileDraft(maximumBytes: original.count)!
        let next = ConversationFileDraft(maximumBytes: other.count)!
        let first = old.begin()!
        let receipt = try old.stage(first, extension: "txt", mediaType: "text/plain",
                                    scope: SyntheticSelection(original))
        precondition(old.matchesOriginal(receipt, bytes: original))
        precondition(!old.matchesOriginal(receipt, bytes: other))
        let consumed = old.consumeVerifiedOriginal(receipt)
        precondition(consumed == original)
        precondition(old.consumeVerifiedOriginal(receipt) == nil)
        precondition(old.receipt == nil)
        old.remove(first)
        precondition(!old.matchesOriginal(receipt, bytes: original))

        let pending = old.begin()!
        let delayed = SyntheticSelection(original)
        delayed.onRead = {
            old.invalidate()
            let replacement = next.begin()!
            let scope = SyntheticSelection(other)
            let staged = try? next.stage(replacement, extension: "txt", mediaType: "text/plain", scope: scope)
            precondition(staged != nil)
        }
        let stale = try? old.stage(pending, extension: "txt", mediaType: "text/plain", scope: delayed)
        precondition(stale == nil && old.receipt == nil && old.begin() == nil)
        precondition(delayed.events == ["begin", "read:7", "end"])
        let live = next.receipt!
        next.cancel(pending)
        next.remove(first)
        precondition(next.matchesOriginal(live, bytes: other) && next.blocksTextOnlySend)
        precondition(!next.matchesOriginal(receipt, bytes: other))
        precondition(!next.matchesOriginal(live, bytes: original))
        next.invalidate()
        precondition(!next.matchesOriginal(live, bytes: other))
    }

    private static func checkDraft(_ text: Data, pdf: Data) throws {
        precondition(ConversationFileDraft(maximumBytes: nil) == nil)
        precondition(ConversationFileDraft(maximumBytes: 0) == nil)
        let draft = ConversationFileDraft(maximumBytes: text.count)!
        let first = draft.begin()!
        precondition(draft.blocksTextOnlySend && draft.begin() == nil)
        draft.cancel(first)
        draft.cancel(first)
        precondition(!draft.blocksTextOnlySend)
        let second = draft.begin()!
        draft.cancel(first)
        let receipt = try draft.stage(second, extension: "txt", mediaType: "text/plain",
                                      scope: SyntheticSelection(text))
        draft.remove(first)
        precondition(draft.receipt == receipt && draft.blocksTextOnlySend && draft.begin() == nil)
        draft.remove(second)
        precondition(!draft.blocksTextOnlySend && draft.receipt == nil)
        let pdfDraft = ConversationFileDraft(maximumBytes: pdf.count)!
        let pdfID = pdfDraft.begin()!
        let staged = try pdfDraft.stage(pdfID, extension: "pdf", mediaType: "application/pdf",
                                        scope: SyntheticSelection(pdf))
        precondition(staged.byteCount == pdf.count && pdfDraft.receipt == staged)
        pdfDraft.invalidate()
        precondition(pdfDraft.receipt == nil && pdfDraft.begin() == nil)
        let cancelled = draft.begin()!
        let interrupted = SyntheticSelection(text)
        interrupted.onRead = { draft.cancel(cancelled) }
        let result = try? draft.stage(cancelled, extension: "txt", mediaType: "text/plain", scope: interrupted)
        precondition(result == nil && !draft.blocksTextOnlySend)
        let late = draft.begin()!
        let selection = SyntheticSelection(text)
        selection.onRead = { draft.invalidate() }
        let rejected = try? draft.stage(late, extension: "txt", mediaType: "text/plain", scope: selection)
        precondition(rejected == nil && draft.receipt == nil && draft.begin() == nil)
    }

    private static func checkLocalFile(_ text: Data) throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().standardizedFileURL
            .appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("sample.txt")
        try text.write(to: file)
        let local = ConversationLocalFile(url: file) { true }
        let count = try local.selectedSize()
        let snapshot = try local.readPrefix(upTo: count + 1)
        let original = try ConversationLocalFile.localMetadata(file)
        try Data("123456".utf8).write(to: file, options: .atomic)
        precondition(snapshot == text)
        let changed = try? ConversationLocalFile.readLocal(file, matching: original, upTo: count + 1)
        precondition(changed == nil)
        let link = directory.appendingPathComponent("link.txt")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        precondition((try? ConversationLocalFile.localMetadata(link)) == nil)
        precondition((try? ConversationLocalFile.localMetadata(directory)) == nil)
    }
}
