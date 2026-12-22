import Foundation
@_spi(SelectedEncounterNative) import OpenAIProvider

/// Owned by the recording route on the same native actor as protection and
/// selected-account changes. An authoritative storage/Settings producer, not
/// a JS payload, supplies the current binding.
@MainActor
final class ProtectedPlanPageOwner {
    enum Denied: Error { case stale }

    /// Settings and ChatGPT credential authority persist a 32-byte random
    /// generation as lower-case hex. Preserve the stored bytes exactly.
    struct SettingsGeneration: Equatable, Sendable {
        private let bytes: Data

        init?(_ value: String) {
            let bytes = Data(value.utf8)
            guard bytes.count == 64, bytes.allSatisfy({ (48 ... 57).contains($0) || (97 ... 102).contains($0) })
            else { return nil }
            self.bytes = bytes
        }
    }

    struct Binding: Equatable, Sendable {
        struct Revision: Equatable, Sendable {
            let id: Data
            let revision: UInt64
        }

        struct Roles: Equatable, Sendable {
            let instruction: Data
            let transcript: Data
            let citations: Data
            let schema: Data
            var tools: Data?
            var policy: Data?
            var continuation: Data?
            /// The final step after a tool result lists no tool.
            var isClosing: Bool {
                tools == nil && continuation != nil
            }
        }

        let operation: Data
        let source: Data
        let recordingRevision: Data
        let revisions: [Revision]
        let account: Data
        let subject: Data
        let model: Data
        let credentialEpoch: SettingsGeneration
        let consentEpoch: SettingsGeneration
        let protection: String
        let roles: Roles
    }

    /// Only an authoritative native recording owner can supply the two witnesses.
    /// The dispatch fence holds the source and consent proof through native resume.
    @MainActor final class Permit {
        let binding: Binding
        private let current: () -> Binding?
        private let deadlineNanoseconds: UInt64
        private let dispatchFence: (Binding, () -> Bool) -> Bool
        private var consumed = false
        private var retired = false

        init(
            binding: Binding,
            lifetimeNanoseconds: UInt64,
            current: @escaping () -> Binding?,
            dispatchFence: @escaping (Binding, () -> Bool) -> Bool,
        ) {
            self.binding = binding
            // Use a monotonic deadline so wall-clock edits cannot extend the one-use receipt.
            deadlineNanoseconds = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) + lifetimeNanoseconds
            self.current = current
            self.dispatchFence = dispatchFence
        }

        func currentBinding() -> Binding? {
            guard !retired, current() == binding else {
                retired = true
                return nil
            }
            return binding
        }

        var available: Bool {
            !consumed && clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) < deadlineNanoseconds && currentBinding() != nil
        }

        func dispatch(_ start: () -> Bool) -> Bool {
            guard available else { return false }
            var didStart = false
            let stillOwned = dispatchFence(binding) {
                guard available else { return false }
                consumed = true
                didStart = start()
                return didStart
            }
            if !didStart || !stillOwned {
                retire()
            }
            return didStart && stillOwned
        }

        func retire() {
            retired = true
        }
    }

    final class Prepared {
        fileprivate let owner: UUID
        fileprivate let generation: UUID
        let binding: Binding
        fileprivate init(owner: UUID, generation: UUID, binding: Binding) {
            self.owner = owner
            self.generation = generation
            self.binding = binding
        }
    }

    private let owner = UUID()
    private var generation = UUID()
    private var operation = Phase.idle
    private enum Phase {
        case idle
        case preparing
        case prepared(Prepared, PreparedEncounterResponse)
        case submitted(Prepared, PreparedEncounterResponse)
        case retired
    }

    private let protection: () -> String?
    private let permit: Permit

    init(permit: Permit, protection: @escaping () -> String?) {
        self.permit = permit
        self.protection = protection
    }

    private func matches(_ binding: Binding, generation: UUID) -> Bool {
        self.generation == generation && protection() == binding.protection && permit.currentBinding() == binding
    }

    func prepare(client: ChatGPTOAuthClient, call: ChatGPTResponsesFunctionCall? = nil) async throws -> Prepared {
        let binding = permit.binding
        let start = generation
        guard case .idle = operation, permit.available, !binding.recordingRevision.isEmpty, !binding.revisions.isEmpty,
              matches(binding, generation: start),
              let account = String(data: binding.account, encoding: .utf8),
              let subject = String(data: binding.subject, encoding: .utf8),
              let model = String(data: binding.model, encoding: .utf8),
              let instruction = String(data: binding.roles.instruction, encoding: .utf8),
              let transcript = String(data: binding.roles.transcript, encoding: .utf8),
              let citations = String(data: binding.roles.citations, encoding: .utf8),
              let schema = String(data: binding.roles.schema, encoding: .utf8),
              let tools = SelectedEncounterPageWire.tools(binding.roles)
        else { throw Denied.stale }
        let policy = binding.roles.policy.map { "\n\n" + String(decoding: $0, as: UTF8.self) } ?? ""
        var exchange: [ChatGPTResponsesMessage] = []
        if let data = binding.roles.continuation {
            guard let call, let read = try? JSONDecoder().decode(SelectedEncounterPageWire.Read.self, from: data),
                  read.id.utf8.elementsEqual(call.id.utf8), let result = read.output.object(for: call.name) else { throw Denied.stale }
            let output = try JSONSerialization.data(withJSONObject: result)
            exchange = [.functionCall(callID: call.id, name: call.name, argumentsJSON: call.argumentsJSON),
                        .functionCallOutput(callID: call.id, output: String(decoding: output, as: UTF8.self))]
        }
        operation = .preparing
        do {
            let suspended = try await client.prepareSelectedEncounterPage(
                .init(accountID: account, subject: subject, model: model, instruction: instruction + policy,
                      transcript: transcript, citations: citations, schema: schema, tools: tools, exchange: exchange),
                admitted: { [weak self] in
                    await self?.matches(binding, generation: start) == true
                },
            )
            guard case .preparing = operation, matches(binding, generation: start), !Task.isCancelled else {
                suspended.cancel()
                throw Denied.stale
            }
            let ticket = Prepared(owner: owner, generation: start, binding: binding)
            operation = .prepared(ticket, suspended)
            return ticket
        } catch {
            retire()
            throw error
        }
    }

    /// Resume inside the issuer's dispatch fence and the same native actor turn.
    func admitAndSubmit(_ ticket: Prepared) -> Bool {
        let binding = permit.binding
        guard ticket.owner == owner,
              case let .prepared(prepared, suspended) = operation,
              prepared === ticket
        else { return false }
        guard !Task.isCancelled, ticket.binding == binding,
              matches(binding, generation: ticket.generation),
              permit.dispatch({
                  suspended.admitAndResume(admitted: {
                      !Task.isCancelled && matches(binding, generation: ticket.generation)
                  })
              })
        else {
            retire()
            return false
        }
        operation = .submitted(ticket, suspended)
        return true
    }

    func completedText(_ ticket: Prepared) async throws -> String {
        try await completed(ticket).text
    }

    func completed(_ ticket: Prepared) async throws -> ChatGPTResponsesResult {
        guard ticket.owner == owner, case let .submitted(submitted, response) = operation, submitted === ticket else { throw Denied.stale }
        do {
            let text = try await response.terminal()
            guard case let .submitted(finalOwner, _) = operation, finalOwner === ticket,
                  !Task.isCancelled, matches(ticket.binding, generation: ticket.generation)
            else { throw Denied.stale }
            operation = .retired
            return text
        } catch {
            retire()
            throw error
        }
    }

    func retire() {
        permit.retire()
        generation = UUID()
        let previous = operation
        operation = .retired
        switch previous {
        case let .prepared(_, suspended), let .submitted(_, suspended): suspended.cancel()
        default: break
        }
    }
}
