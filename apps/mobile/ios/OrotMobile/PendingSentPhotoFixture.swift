#if OROT_TESTS && targetEnvironment(simulator)
    import CoreFoundation
    import UIKit

    /// The opted-in URL protocol can hold one validated request. The test can
    /// release it or observe cancellation without sending a callback to a stopped task.
    final class PendingSentPhotoFixture: @unchecked Sendable {
        static let groupCaption = "Synthetic pending pair." + String(repeating: " Keep the Sending receipt visible while this caption wraps.", count: 3)

        static let current: PendingSentPhotoFixture? = {
            guard OwnedSentPhotoTransportFixture.requested,
                  let raw = UserDefaults.standard.string(forKey: "OROT_TEST_PENDING_PHOTO_SESSION"),
                  let session = UUID(uuidString: raw)
            else { return nil }
            return PendingSentPhotoFixture(session: session)
        }()

        private let session: UUID
        private let lock = NSLock()
        private var submitted = 0
        private var unexpected = false
        private var owner: ObjectIdentifier?
        private var response: (() -> Void)?
        private var stage = "idle"

        private init(session: UUID) {
            self.session = session
            for command in ["inspect", "release", "protection-loss"] {
                CFNotificationCenterAddObserver(
                    CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(),
                    { _, observer, name, _, _ in
                        guard let observer, let name else { return }
                        let fixture = Unmanaged<PendingSentPhotoFixture>.fromOpaque(observer).takeUnretainedValue()
                        let command = (name.rawValue as String).split(separator: ".").last
                        fixture.command(command)
                    }, name(command).rawValue, nil, .deliverImmediately,
                )
            }
        }

        private func name(_ event: String) -> CFNotificationName {
            CFNotificationName("com.orot.tests.pending-sent-photo.\(session.uuidString).\(event)" as CFString)
        }

        private func signal(_ event: String) {
            CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), name(event), nil, nil, true)
        }

        static func admit(_ request: URLProtocol, valid: Bool) -> Bool {
            current?.recordAttempt(request, valid: valid) ?? valid
        }

        /// Count every owned responses POST, including one rejected by the JPEG/caption validator.
        private func recordAttempt(_ request: URLProtocol, valid: Bool) -> Bool {
            lock.withLock {
                submitted += 1
                guard valid, !unexpected, owner == nil, submitted <= 2 else {
                    unexpected = true
                    return false
                }
                owner = ObjectIdentifier(request)
                stage = "admitted"
                return true
            }
        }

        func hold(_ request: URLProtocol, respond: @escaping () -> Void) -> Bool {
            let receipt = lock.withLock { () -> String? in
                guard owner == ObjectIdentifier(request), response == nil else { return nil }
                response = respond
                stage = "held"
                return "held-\(submitted)"
            }
            guard let receipt else { return false }
            signal(receipt)
            return true
        }

        func cancel(_ request: URLProtocol) {
            let receipt = lock.withLock { () -> String? in
                guard owner == ObjectIdentifier(request) else { return nil }
                response = nil
                owner = nil
                stage = "stopped"
                return "stopped-\(submitted)"
            }
            if let receipt {
                signal(receipt)
            }
        }

        private func inspection() -> String {
            lock.withLock { "\(unexpected ? "unexpected" : stage)-\(submitted)" }
        }

        private func command(_ command: Substring?) {
            switch command {
            case "inspect":
                signal(inspection())
            case "protection-loss":
                // A synthetic UIKit notification exercises the existing listener;
                // the test does not claim that the Simulator's files were locked.
                DispatchQueue.main.async {
                    NotificationCenter.default.post(name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: UIApplication.shared)
                }
            case "release":
                let (work, receipt) = lock.withLock { () -> (() -> Void, String)? in
                    guard let response else {
                        return stage == "stopped" ? ({}, "discarded-\(submitted)") : nil
                    }
                    self.response = nil
                    owner = nil
                    stage = "released"
                    return (response, "released-\(submitted)")
                } ?? ({}, "release-unavailable")
                work()
                signal(receipt)
            default:
                break
            }
        }
    }
#endif
