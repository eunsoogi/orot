import CryptoKit
import Foundation

/// Joins a native normalized picker selection to one stock decoded send. It
/// owns no bytes or file paths and does not authorize reading or writing a file.
public final class OwnedPhotoAcceptedSourceBinding {
    private static let maxImageBytes = 2 * 1024 * 1024
    private static let maxGroupBytes = 4 * 1024 * 1024

    /// A separate exact, already enrolled local retention scope. Never derived from
    /// the provider account ID, the send grant, the reply, or the bridge receipt.
    public final class Enrollment {
        fileprivate let account: String
        fileprivate let model: String
        fileprivate let current: () -> Bool

        public init(account: String, model: String, current: @escaping () -> Bool) {
            self.account = account
            self.model = model
            self.current = current
        }
    }

    /// One distinct native picker operation. The ordinary selector never supplies
    /// it. A UUID only correlates the input held by this private owner; it grants nothing.
    public final class Selection {
        private let routeCurrent: () -> Bool
        private let enrollment: Enrollment
        private var originals: [(token: UUID, digest: SHA256.Digest)]?
        private var captured = false
        private var retired = false

        public init(enrollment: Enrollment, routeCurrent: @escaping () -> Bool) {
            self.enrollment = enrollment
            self.routeCurrent = routeCurrent
        }

        private func current() -> Bool {
            guard !retired else { return false }
            guard routeCurrent(), enrollment.current() else {
                retire()
                return false
            }
            return true
        }

        /// Capture only the normalized ordered images after the exact picker finishes and dismisses.
        public func capture(_ nativeNormalizedJPEGs: [Data]) -> [UUID]? {
            dispatchPrecondition(condition: .onQueue(.main))
            guard !captured, current(), validGroup(nativeNormalizedJPEGs) else { return nil }
            let identities = nativeNormalizedJPEGs.map { (token: UUID(), digest: SHA256.hash(data: $0)) }
            guard current(), Set(identities.map(\.token)).count == identities.count else { return nil }
            captured = true
            originals = identities
            return identities.map(\.token)
        }

        public func bind(
            tokens: [UUID],
            request: ChatGPTResponsesRequest,
            reply: String,
            account: String,
            owner: PhotoTerminalReceiptGate.Owner,
        ) -> OwnedPhotoAcceptedSourceBinding? {
            dispatchPrecondition(condition: .onQueue(.main))
            guard let offered = originals, current(), (1 ... offered.count).contains(tokens.count),
                  Set(tokens).count == tokens.count
            else { return nil }
            let indices = tokens.compactMap { token in offered.firstIndex { $0.token == token } }
            // Removal in the composer is valid; reordering, replay and replacing with
            // equal bytes from another picker operation do not prove original ownership.
            guard indices.count == tokens.count, indices == indices.sorted() else { return nil }
            originals = nil
            guard PhotoTerminalReceiptGate.acceptsRequestID(reply), account == enrollment.account,
                  request.model == enrollment.model, let images = inputImages(request),
                  images.count == tokens.count, validGroup(images)
            else { return nil }
            let selected = indices.map { offered[$0].digest }
            guard zip(images, selected).allSatisfy({ SHA256.hash(data: $0.0) == $0.1 }),
                  current(), let originalBinding = owner.bindOriginal(), current()
            else { return nil }
            return OwnedPhotoAcceptedSourceBinding(
                identity: ByteIdentity(reply: reply, order: selected, original: originalBinding),
                owner: owner, enrollment: enrollment, originalBinding: originalBinding,
                current: { [weak self] in self?.current() == true },
            )
        }

        public func belongs(toAccount account: String) -> Bool {
            dispatchPrecondition(condition: .onQueue(.main))
            return enrollment.account == account
        }

        public func retire() {
            dispatchPrecondition(condition: .onQueue(.main))
            originals = nil
            retired = true
        }
    }

    /// The protected file owner may compare bytes it already authorizes and owns.
    /// It still independently re-proves enrollment, SQL, source and protection.
    public struct ByteIdentity: Sendable {
        public let reply: String
        fileprivate let order: [SHA256.Digest]
        let original: UUID

        public func matchesBorrowedBytes(_ images: [Data]) -> Bool {
            images.count == order.count && validGroup(images) &&
                zip(images, order).allSatisfy { SHA256.hash(data: $0.0) == $0.1 }
        }
    }

    private let identity: ByteIdentity
    private let owner: PhotoTerminalReceiptGate.Owner
    private let enrollment: Enrollment
    private let originalBinding: UUID
    private let current: () -> Bool
    private var pending = true
    private var staged = false

    private init(
        identity: ByteIdentity,
        owner: PhotoTerminalReceiptGate.Owner,
        enrollment: Enrollment,
        originalBinding: UUID,
        current: @escaping () -> Bool,
    ) {
        self.identity = identity
        self.owner = owner
        self.enrollment = enrollment
        self.originalBinding = originalBinding
        self.current = current
    }

    /// Capture only independently bound stock decoder bytes. No copy is made
    /// in the ordinary route, where no enrolled protected writer is installed.
    public func stageDecoded(_ request: ChatGPTResponsesRequest, expires: UInt64) -> DecodedPhotoCustody? {
        dispatchPrecondition(condition: .onQueue(.main))
        guard pending, !staged, current(), DispatchTime.now().uptimeNanoseconds < expires,
              let images = Self.inputImages(request), identity.matchesBorrowedBytes(images), current()
        else { return nil }
        staged = true
        // Bound the optional byte copy, not the original request or caption.
        let absoluteLimit = (DispatchTime.now() + .seconds(300)).uptimeNanoseconds
        return DecodedPhotoCustody(images, identity: identity, expires: min(expires, absoluteLimit))
    }

    public func accept(_ delivery: PhotoTerminalReceiptGate.Delivery) -> ByteIdentity? {
        dispatchPrecondition(condition: .onQueue(.main))
        guard pending else { return nil }
        // Scope loss is terminal; an unlock or newer enrollment cannot rebind it.
        pending = false
        guard current(), delivery.belongs(to: owner, request: identity.reply, account: enrollment.account, original: originalBinding),
              current()
        else { return nil }
        return identity
    }

    private static func validGroup(_ values: [Data]) -> Bool {
        (1 ... 3).contains(values.count) && values.allSatisfy { data in
            (4 ... maxImageBytes).contains(data.count) &&
                data.prefix(2).elementsEqual([0xFF, 0xD8]) && data.suffix(2).elementsEqual([0xFF, 0xD9])
        } && values.reduce(0) { $0 + $1.count } <= maxGroupBytes
    }

    private static func inputImages(_ request: ChatGPTResponsesRequest) -> [Data]? {
        guard request.tools.isEmpty, request.toolChoice == nil, request.publicWebQuery == nil,
              request.transportScope == nil, request.messages.count == 1
        else { return nil }
        switch request.messages[0] {
        case let .userPhoto(_, image): return [image]
        case let .userPhotoGroup(_, images): return images
        default: return nil
        }
    }
}
