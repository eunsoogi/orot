import Foundation

/// No database, credentials, tool arguments or output bytes cross this fence.
final class LiveNativeResultDispatchAuthority: @unchecked Sendable {
    enum ResultKind: Equatable {
        case aggregate
        case canonicalHealth
        case canonicalRead(String)

        func allows(_ output: String) -> Bool {
            switch self {
            case .aggregate: (1 ... 2048).contains(output.utf8.count)
            case .canonicalHealth: LiveCommonToolCatalog.validResult(RealtimeVoiceCanonicalHealthAdmission.name, output)
            case let .canonicalRead(name): LiveCommonToolCatalog.validResult(name, output)
            }
        }
    }

    final class Ticket: @unchecked Sendable {
        private enum Phase { case pending, claimed, output, awaitingWire, finished, retired }
        private let lock = NSLock()
        let call: String
        let challenge: String
        let resultKind: ResultKind
        let continuationDelegation: String?
        var requiresWireReceipt: Bool {
            continuationDelegation != nil
        }

        // Set only by the current native bridge before enqueue; digest of the declared-wire name projection.
        private(set) var declaredProjection: Data?
        func bindDeclaredProjection(_ digest: Data) -> Bool {
            lock.lock(); defer { lock.unlock() }
            guard phase == .claimed, declaredProjection == nil else { return false }
            declaredProjection = digest; return true
        }

        func canStartDeclaredResult() -> Bool {
            lock.lock(); defer { lock.unlock() }
            return phase == .claimed && completion != nil && deadlineAt.map { DispatchTime.now() < $0 } == true
        }

        private var phase = Phase.pending
        private struct Resolver: @unchecked Sendable { let call: (Bool) -> Void }
        private var completion: Resolver?
        private var queueRetirement: Resolver?
        private var deadline: DispatchWorkItem?
        private var deadlineAt: DispatchTime?

        fileprivate init(call: String, challenge: String, resultKind: ResultKind, continuationDelegation: String?) {
            self.call = call; self.challenge = challenge
            self.resultKind = resultKind; self.continuationDelegation = continuationDelegation
        }

        /// True once any frame was given to the socket, even if its receipt never came.
        private(set) var hasHandedFrame = false

        func claim() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard phase == .pending else { return false }
            phase = .claimed
            return true
        }

        func bind(timeout: DispatchTimeInterval = .seconds(10), _ completion: @escaping (Bool) -> Void) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard phase == .claimed, self.completion == nil else { return false }
            self.completion = Resolver(call: completion)
            let expires = DispatchTime.now() + timeout
            let work = DispatchWorkItem { [weak self] in self?.retire() }
            deadline = work
            deadlineAt = expires
            DispatchQueue.main.asyncAfter(deadline: expires, execute: work)
            return true
        }

        func observeQueueRetirement(_ observer: @escaping (Bool) -> Void) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard phase == .claimed, completion != nil, queueRetirement == nil else { return false }
            queueRetirement = Resolver(call: observer)
            return true
        }

        /// Only the real synchronous native socket submission runs under this lock.
        /// No React, owner checks, transport completion or arbitrary callbacks run under it.
        func submit(_ send: () -> Void) -> Bool {
            lock.lock()
            guard completion != nil, phase == .claimed || phase == .output else {
                lock.unlock()
                return false
            }
            guard let deadlineAt, DispatchTime.now() < deadlineAt else {
                lock.unlock()
                retire()
                return false
            }
            hasHandedFrame = true
            let last = phase == .output
            phase = last ? (requiresWireReceipt ? .awaitingWire : .finished) : .output
            send()
            let settled = last && !requiresWireReceipt
            let callback = settled ? completion : nil
            if settled {
                completion = nil; queueRetirement = nil
                deadline?.cancel(); deadline = nil; self.deadlineAt = nil
            }
            lock.unlock()
            callback?.call(true)
            return true
        }

        func acknowledgeWire() -> Bool {
            lock.lock()
            guard phase == .awaitingWire, let deadlineAt, DispatchTime.now() < deadlineAt else { lock.unlock(); return false }
            phase = .finished
            let callback = completion
            completion = nil; queueRetirement = nil
            deadline?.cancel(); deadline = nil; self.deadlineAt = nil
            lock.unlock()
            callback?.call(true)
            return true
        }

        func retire() {
            lock.lock()
            guard phase != .finished, phase != .retired else { lock.unlock(); return }
            let callback = completion
            let observer = queueRetirement
            let partial = phase == .output || phase == .awaitingWire
            completion = nil; queueRetirement = nil
            deadline?.cancel(); deadline = nil; deadlineAt = nil
            phase = .retired
            lock.unlock()
            DispatchQueue.main.async {
                observer?.call(partial)
                callback?.call(false)
            }
        }
    }

    private let lock = NSLock()
    private var current: Ticket?

    func begin(call: String, challenge: String) -> Ticket {
        install(call: call, challenge: challenge, resultKind: .aggregate)
    }

    func beginCanonicalHealth(
        call: String,
        challenge: String,
        admission: RealtimeVoiceCanonicalHealthAdmission,
        base: LiveResponsesSettingsGrant,
        key: String,
        read: (String, String) -> [String: Any]?,
    ) -> Ticket? {
        guard admission.current(base: base, key: key, read: read) else { return nil }
        return install(call: call, challenge: challenge, resultKind: .canonicalHealth)
    }

    /// Common V3/V4 owns a separate authority instance and mints only its catalog's canonical result ticket.
    func beginV3Canonical(call: String, challenge: String, delegation: String, resultKind: ResultKind = .canonicalHealth,
                          current: () -> Bool) -> Ticket?
    {
        guard current(), resultKind != .aggregate else { return nil }
        return install(call: call, challenge: challenge, resultKind: resultKind, continuationDelegation: delegation)
    }

    private func install(call: String, challenge: String, resultKind: ResultKind, continuationDelegation: String? = nil) -> Ticket {
        let next = Ticket(call: call, challenge: challenge, resultKind: resultKind, continuationDelegation: continuationDelegation)
        lock.lock()
        let old = current
        current = next
        lock.unlock()
        old?.retire()
        return next
    }

    private func exact(call: String, challenge: String) -> Ticket? {
        lock.lock()
        defer { lock.unlock() }
        guard current?.call == call, current?.challenge == challenge else { return nil }
        return current
    }

    func claim(call: String, challenge: String) -> Bool {
        exact(call: call, challenge: challenge)?.claim() == true
    }

    func retire(call: String, challenge: String) -> Bool {
        // A mismatched or stale key can never affect a replacement ticket.
        exact(call: call, challenge: challenge)?.retire()
        return true
    }
}

/// Keep content-free timings for the shared Live tool dispatch after retiring the old mailbox.
enum LiveManagedToolLatency: String {
    case delegationToToolTerminal = "delegation_to_tool_terminal"
    case settleToSocketSubmission = "settle_to_socket_submission"
    case authorizationQueue = "authorization_queue"
    case continuationSendCallback = "continuation_send_callback"
    case terminalToOwnedTool = "terminal_to_owned_tool"

    private static let enabled = ProcessInfo.processInfo.arguments.contains("-OROT_PROVIDER_DIAGNOSTICS")

    static func start() -> DispatchTime? {
        enabled ? .now() : nil
    }

    struct ApprovalTiming {
        let terminal: DispatchTime?
        let queued: DispatchTime?
        let observe: ((LiveManagedToolLatency, UInt64) -> Void)?

        func finish() {
            LiveManagedToolLatency.finish(.authorizationQueue, since: queued, observe: observe)
            LiveManagedToolLatency.finish(.terminalToOwnedTool, since: terminal, observe: observe)
        }
    }

    /// Preserve the existing main-queue hop and its cancellation ordering.
    /// The caller emits only after re-proving the same accepted request.
    static func queuedApproval(
        _ observe: ((Self, UInt64) -> Void)?,
        _ proceed: @escaping (Bool, ApprovalTiming) -> Void,
    ) -> (Bool) -> Void {
        let terminal = enabled || observe != nil ? DispatchTime.now() : nil
        return { granted in
            let queued = terminal.map { _ in DispatchTime.now() }
            let timing = ApprovalTiming(terminal: terminal, queued: queued, observe: observe)
            DispatchQueue.main.async { proceed(granted, timing) }
        }
    }

    static func finish(_ stage: Self, since start: DispatchTime?, observe: ((Self, UInt64) -> Void)? = nil, at end: DispatchTime? = nil) {
        guard let start else { return }
        let now = (end ?? .now()).uptimeNanoseconds
        guard now >= start.uptimeNanoseconds else { return }
        let elapsed = (now - start.uptimeNanoseconds) / 1_000_000
        guard elapsed <= 300_000 else { return }
        observe?(stage, elapsed)
        if enabled {
            NSLog("OROT_PROVIDER_DIAGNOSTIC layer=app feature=live_health stage=%@ elapsed_ms=%d", stage.rawValue, Int(elapsed))
        }
    }
}
