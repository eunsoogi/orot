import Foundation

/// The synchronous RN probes are lock-only. They cannot wait on UIKit, perform
/// SQL, or mint ownership on the JavaScript thread.
final class OwnedColdPhotoDisplayGate: Sendable {
    struct Admission: Sendable {
        let token: UUID
        let current: @Sendable () -> Bool
        let admits: @Sendable (String) -> Bool
    }

    private let state = LockedAdmission()

    func install(_ admission: Admission) {
        state.update { $0 = admission }
    }

    func retire(_ token: UUID) {
        state.update {
            if $0?.token == token {
                $0 = nil
            }
        }
    }

    func allows(_ token: UUID, reply: String? = nil) -> Bool {
        guard let captured = state.update({ $0 }), captured.token == token,
              captured.current(),
              reply.map({ captured.admits($0) }) ?? true,
              captured.current()
        else { return false }
        return state.update { $0?.token == token }
    }

    private final class LockedAdmission: @unchecked Sendable {
        private let lock = NSLock()
        private var value: Admission?

        func update<T>(_ body: (inout Admission?) -> T) -> T {
            lock.lock()
            defer { lock.unlock() }
            return body(&value)
        }
    }
}
