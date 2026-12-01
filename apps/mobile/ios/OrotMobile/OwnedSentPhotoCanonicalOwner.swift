import Foundation
import OpenAIProvider

/// Installation belongs to the native canonical database owner in this runtime.
/// Closures must capture one connection and its sticky protection/enrollment
/// epoch. A JS database, transcript permit, or archive marker cannot construct it.
@MainActor
struct OwnedSentPhotoCanonicalOwner {
    typealias Intent = OwnedSentPhotoGroupWriter.Intent
    private static let writerQueue = DispatchQueue(label: "orot.sent-photo-adoption", qos: .utility)
    private static let pickerLifetime: UInt64 = 300_000_000_000

    @MainActor struct Enrollment {
        let device: ConversationPhotoDeviceSeal
        let binding: ConversationPhotoDeviceSeal.Binding
        let selected: ConversationPhotoSettingsEnrollmentIssuer.Selection
        let current: @MainActor () -> Bool
    }

    @MainActor struct Display {
        let sessionID: String
        let sessionVersion: Int64
        let generation: Int64
        let enrollment: Enrollment
        let workerCurrent: @Sendable () -> Bool
        /// A snapshot of native-approved reply membership, never a JS proposal.
        let admits: @Sendable (String) -> Bool
        let committed: @MainActor (String) async -> Intent?
        /// Retire synchronously on route/deletion, protected owner, selection,
        /// enrollment, or connection loss. A new epoch cannot revive this one.
        let observeLoss: (@escaping @MainActor () -> Void) -> () -> Void

        func owns(_ intent: Intent, reply: String) -> Bool {
            intent.valid && intent.reply == reply && intent.sessionID == sessionID &&
                intent.sessionVersion == sessionVersion && intent.generation == generation
        }
    }

    /// Resolve the independently bound durable session for the native mount.
    /// The generation names the mount only, never a durable row or enrollment.
    let openDisplay: @MainActor (UUID) async -> Display?

    @MainActor struct Capture {
        let account: String
        let enrollment: Enrollment
        let workerCurrent: @Sendable () -> Bool
        let observeLoss: (@escaping @Sendable () -> Void) -> () -> Void
        /// Try a bounded transaction on the same primary. The exact reply
        /// must already be committed; permission to send does not qualify.
        let reserve: (OwnedPhotoAcceptedSourceBinding.ByteIdentity, Int) -> ReservedWrite?
    }

    let openCapture: @MainActor () -> Capture?

    /// The same native composition can be installed on the stock picker.
    /// Without the protected owner the ordinary transient picker stays usable.
    func captureOriginal() -> OpenAIProviderPhotoTerminal.OriginalSource? {
        guard let mounted = ConversationPhotoRouteOwner.shared.captureCurrentAttachment(),
              let capture = openCapture(), capture.enrollment.current(), capture.workerCurrent()
        else { return nil }
        let selected = capture.enrollment.selected
        guard selected.providerID == "chatgpt-plan:\(capture.account):\(selected.modelID)", mounted() else { return nil }
        let enrollment = OwnedPhotoAcceptedSourceBinding.Enrollment(
            account: capture.account, model: selected.modelID,
            current: { MainActor.assumeIsolated { capture.enrollment.current() } },
        )
        let selection = OwnedPhotoAcceptedSourceBinding.Selection(
            enrollment: enrollment, routeCurrent: { MainActor.assumeIsolated { mounted() } },
        )
        return .init(
            selection: selection, expires: DispatchTime.now().uptimeNanoseconds + Self.pickerLifetime,
            authorityCurrent: capture.workerCurrent, observeAuthorityLoss: capture.observeLoss,
            queue: Self.writerQueue,
            prepare: { identity, borrowed, stillBorrowed in
                MainActor.assumeIsolated {
                    guard mounted(), capture.enrollment.current(), stillBorrowed(),
                          let write = capture.reserve(identity, borrowed.count),
                          write.enrollment.binding == capture.enrollment.binding,
                          write.enrollment.selected == selected, mounted(), stillBorrowed()
                    else { return nil }
                    return write.prepare(identity: identity, borrowed: borrowed, stillBorrowed: stillBorrowed)
                }
            },
        )
    }

    @MainActor struct ReservedWrite {
        let intent: Intent
        let enrollment: Enrollment
        let ports: OwnedSentPhotoGroupComposition.WorkerPorts

        /// Native terminal custody provides the accepted bytes once. The
        /// canonical owner must already have reserved this ordered intent
        /// against the exact completed reply, then claim and adopt atomically
        /// under its fence. Failed adoption leaves cleanup to durable receipts.
        func prepare(
            identity: OwnedPhotoAcceptedSourceBinding.ByteIdentity,
            borrowed: [UnsafeRawBufferPointer],
            stillBorrowed: @escaping @Sendable () -> Bool,
        ) -> DecodedPhotoCustody.Writer? {
            guard intent.valid, intent.reply == identity.reply,
                  intent.files.count == borrowed.count, enrollment.current()
            else { return nil }
            return OwnedSentPhotoGroupComposition.prepare(
                intent: intent, identity: identity, borrowed: borrowed, stillBorrowed: stillBorrowed,
                device: enrollment.device, enrollment: enrollment.binding, selected: enrollment.selected,
                currentPair: { enrollment.current() }, ports: ports,
            )
        }
    }
}
