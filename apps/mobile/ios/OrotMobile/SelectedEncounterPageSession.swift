import CoreFoundation
import Foundation
import OpenAIProvider

/// The V1 bridge supplies a claim to match against a native permit. It has no
/// representation for account subject, consent, protection, or storage ownership.
struct SelectedEncounterPageClaim: Equatable, Sendable {
    typealias Binding = ProtectedPlanPageOwner.Binding

    let operation: Data
    let source: Data
    let account: Data
    let model: Data
    let revisions: [Binding.Revision]
    let roles: Binding.Roles

    init?(_ entry: NSDictionary) {
        guard Set(entry.allKeys.compactMap { $0 as? String }) == ["operation", "source", "account", "model", "revisions", "wire"],
              entry.count == 6,
              let operation = Self.string(entry["operation"]),
              let source = Self.string(entry["source"]),
              let account = Self.string(entry["account"]),
              let model = Self.string(entry["model"]),
              let raw = entry["revisions"] as? [NSDictionary], (1 ... 8).contains(raw.count),
              let wire = entry["wire"] as? [String: String],
              Set(wire.keys) == ["instruction", "transcript", "citations", "schema"],
              let instruction = Self.string(wire["instruction"], maximum: 2_000_000),
              let transcript = Self.string(wire["transcript"], maximum: 2_000_000),
              let citations = Self.string(wire["citations"], maximum: 2_000_000),
              let schema = Self.string(wire["schema"], maximum: 2_000_000),
              instruction.count + transcript.count + citations.count + schema.count <= 2_000_000
        else { return nil }

        var revisions = [Binding.Revision]()
        var seen = Set<Data>()
        for item in raw {
            guard item.count == 2, let id = Self.string(item["id"]), seen.insert(id).inserted,
                  let number = item["revision"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                  (1 ... 9_007_199_254_740_991).contains(number.doubleValue),
                  let revision = UInt64(exactly: number.doubleValue)
            else { return nil }
            revisions.append(.init(id: id, revision: revision))
        }
        self.operation = operation
        self.source = source
        self.account = account
        self.model = model
        self.revisions = revisions
        roles = .init(instruction: instruction, transcript: transcript, citations: citations, schema: schema)
    }

    func matches(_ binding: Binding) -> Bool {
        operation == binding.operation && source == binding.source &&
            account == binding.account && model == binding.model &&
            revisions == binding.revisions && roles == binding.roles
    }

    private static func string(_ value: Any?, maximum: Int = 1024) -> Data? {
        guard let value = value as? String, (1 ... maximum).contains(value.utf8.count) else { return nil }
        return Data(value.utf8)
    }
}

/// A session belongs to one React runtime. The application can install it
/// only from its native storage owner, whose issuer rebuilds the exact binding
/// and supplies a current source/Settings fence. Opaque tokens only address
/// one suspended operation within this session.
@MainActor
final class SelectedEncounterPageAttempts {
    private var spent = Set<Data>()

    func claim(_ operation: Data) -> Bool {
        spent.insert(operation).inserted
    }
}

@MainActor
final class SelectedEncounterPageSession {
    typealias Issue = (SelectedEncounterPageClaim) async -> ProtectedPlanPageOwner.Permit?

    private final class Slot {
        var owner: ProtectedPlanPageOwner?
        var prepared: ProtectedPlanPageOwner.Prepared?
        var completing = false
    }

    private let issue: Issue
    private let protection: () -> String?
    private let client: ChatGPTOAuthClient
    private var slots: [String: Slot] = [:]
    private let attempts: SelectedEncounterPageAttempts
    private var retired = false

    init(
        issue: @escaping Issue,
        protection: @escaping () -> String?,
        client: ChatGPTOAuthClient,
        attempts: SelectedEncounterPageAttempts? = nil,
    ) {
        self.issue = issue
        self.protection = protection
        self.client = client
        self.attempts = attempts ?? SelectedEncounterPageAttempts()
    }

    func prepare(_ claim: SelectedEncounterPageClaim) async -> String? {
        guard !retired, protection() != nil, attempts.claim(claim.operation) else { return nil }
        let token = UUID().uuidString
        let slot = Slot()
        slots[token] = slot
        guard let permit = await issue(claim), slots[token] === slot,
              claim.matches(permit.binding)
        else {
            retire(token)
            return nil
        }
        let owner = ProtectedPlanPageOwner(permit: permit, protection: protection)
        slot.owner = owner
        do {
            slot.prepared = try await owner.prepare(client: client)
            guard slots[token] === slot else { return nil }
            return token
        } catch {
            retire(token)
            return nil
        }
    }

    func arm(_ token: String) -> Bool {
        guard let slot = slots[token], let owner = slot.owner, let ticket = slot.prepared,
              owner.admitAndSubmit(ticket)
        else { return false }
        return true
    }

    func complete(_ token: String) async -> String? {
        guard let slot = slots[token], !slot.completing,
              let owner = slot.owner, let ticket = slot.prepared
        else { return nil }
        slot.completing = true
        defer { retire(token) }
        guard let text = try? await owner.completedText(ticket), slots[token] === slot else { return nil }
        return text
    }

    func retire(_ token: String) {
        guard let slot = slots.removeValue(forKey: token) else { return }
        slot.owner?.retire()
    }

    func invalidate() {
        retired = true
        for token in Array(slots.keys) {
            retire(token)
        }
    }
}
