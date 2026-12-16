import CryptoKit
import Foundation
#if canImport(UIKit)
    import UIKit
#endif

/// The app's canonical connection is the only production reader. It runs the
/// callback synchronously with competing writers excluded, including at delivery.
protocol ConversationMaterialReading: AnyObject {
    func withConversationMaterial(id: String, inspect: (String) -> Bool) -> Bool
}

/// A row locator does not include any answer, source record or export payload.
struct ConversationMaterialSelection: Decodable {
    let id: String
    let session: String
    let version: Int64
    let generation: Int64
    let schema: Int64
    let createdAt: String
    let kind: String
    let anchor: String

    static func decode(_ fields: [String: Any]) -> Self? {
        guard fields.count == 8, JSONSerialization.isValidJSONObject(fields),
              let data = try? JSONSerialization.data(withJSONObject: fields),
              let value = try? JSONDecoder().decode(Self.self, from: data),
              !value.id.isEmpty, !value.session.isEmpty, !value.createdAt.isEmpty,
              value.version >= 0, value.generation >= 0, value.schema >= 0,
              value.kind == "possibilities" || value.kind == "health_pattern",
              value.anchor.hasPrefix("generated-report-owner-"),
              value.anchor.hasSuffix("-conversation:\(value.id)")
        else { return nil }
        return value
    }
}

private struct ConversationMaterialSnapshot: Decodable {
    let id: String
    let session: String
    let version: Int64
    let generation: Int64
    let schema: Int64
    let createdAt: String
    let kind: String
    let external: Int64
    let local: Int64
    let answer: String

    func matches(_ selection: ConversationMaterialSelection) -> Bool {
        id.utf8.elementsEqual(selection.id.utf8) && session.utf8.elementsEqual(selection.session.utf8) &&
            createdAt == selection.createdAt && kind == selection.kind &&
            version == selection.version && generation == selection.generation &&
            schema == selection.schema && external >= 0 && local >= 0 &&
            !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !answer.utf8.contains(0)
    }

    /// Refuse any database mutation since the strict source check started, even
    /// if the answer bytes, identifier or current grant happen to look the same.
    var revision: Revision {
        Revision(
            local: local, external: external,
            digest: SHA256.hash(data: Data(answer.utf8)).map { String(format: "%02x", $0) }.joined(),
        )
    }

    struct Revision: Equatable {
        let local: Int64
        let external: Int64
        let digest: String
    }
}

/// The first native sample precedes app-side validation of the saved sources.
/// Retain only its revision. Neither preparing nor presenting vends the answer.
@MainActor
final class ConversationMaterialGrant {
    private enum Phase { case preparing, presenting, presented, retired }
    private var phase = Phase.preparing
    private let selection: ConversationMaterialSelection
    private let store: ConversationMaterialReading
    private let revision: ConversationMaterialSnapshot.Revision
    private(set) var delivered = false

    init?(selection: ConversationMaterialSelection, store: ConversationMaterialReading, current: () -> Bool) {
        var original: ConversationMaterialSnapshot.Revision?
        guard current(), store.withConversationMaterial(id: selection.id, inspect: { raw in
            guard let sample = Self.read(raw, selection) else { return false }
            original = sample.revision
            return current()
        }), let original, current() else { return nil }
        self.selection = selection
        self.store = store
        revision = original
    }

    private static func read(_ raw: String, _ selection: ConversationMaterialSelection) -> ConversationMaterialSnapshot? {
        guard let snapshot = try? JSONDecoder().decode(ConversationMaterialSnapshot.self, from: Data(raw.utf8)),
              snapshot.matches(selection)
        else { return nil }
        return snapshot
    }

    func retire() {
        phase = .retired
    }

    func present(approvedDigest: String, current: () -> Bool, show: () -> Void) -> Bool {
        guard phase == .preparing, approvedDigest == revision.digest else {
            retire()
            return false
        }
        phase = .presenting
        return withCurrentAnswer(.presenting, current) { _ in show() }
    }

    func confirmPresentation() -> Bool {
        guard phase == .presenting else { return false }
        phase = .presented
        return true
    }

    func deliver(current: () -> Bool, handoff: (String) -> Void) -> Bool {
        guard phase == .presented else { return false }
        return withCurrentAnswer(.presented, current) { answer in
            delivered = true
            handoff(answer)
        }
    }

    private func withCurrentAnswer(_ required: Phase, _ current: () -> Bool, _ use: (String) -> Void) -> Bool {
        guard current(), store.withConversationMaterial(id: selection.id, inspect: { raw in
            guard let value = Self.read(raw, selection), value.revision == revision,
                  current(), phase == required
            else { return false }
            use(value.answer)
            return true
        }) else {
            retire()
            return false
        }
        return true
    }
}

#if canImport(UIKit)
    #if OROT_TESTS && (targetEnvironment(simulator) || targetEnvironment(macCatalyst))
        private extension ConversationMaterialGrant {
            var awaitingFirstItem: Bool {
                phase == .presented && !delivered
            }
        }
    #endif

    /// An empty placeholder is safe for activity discovery. Only a concrete
    /// destination may request the checked answer after presentation completes.
    @MainActor
    final class ConversationMaterialItem: NSObject, UIActivityItemSource {
        #if OROT_TESTS && (targetEnvironment(simulator) || targetEnvironment(macCatalyst))
            static let willProvideItem = Notification.Name("OrotConversationMaterialWillProvideItem")
            static let didProvideItem = Notification.Name("OrotConversationMaterialDidProvideItem")
            private var observedRequest = false
        #endif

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
                #if OROT_TESTS && (targetEnvironment(simulator) || targetEnvironment(macCatalyst))
                    // Synchronous, controller-scoped fixture changes land after a concrete
                    // request but before the original reader and owner are checked again.
                    let observe = !observedRequest && grant.awaitingFirstItem && ownsPresentation(activity)
                    if observe, let type {
                        observedRequest = true
                        NotificationCenter.default.post(name: Self.willProvideItem, object: activity, userInfo: ["activityType": type.rawValue])
                    }
                #endif
                var result: NSString?
                let accepted = grant.deliver(current: { self.ownsPresentation(activity) }) { answer in
                    result = answer as NSString
                }
                #if OROT_TESTS && (targetEnvironment(simulator) || targetEnvironment(macCatalyst))
                    // Report only the decision. The observer never receives the answer.
                    if observe {
                        NotificationCenter.default.post(name: Self.didProvideItem, object: activity, userInfo: ["provided": accepted && result != nil])
                    }
                #endif
                return accepted ? result : nil
            }
        }
    }
#endif
