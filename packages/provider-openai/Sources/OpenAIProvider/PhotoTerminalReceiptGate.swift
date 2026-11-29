import Foundation

/// Main-queue receipt state only. A returned echo proves bridge delivery, not authorization to retain media.
public final class PhotoTerminalReceiptGate {
    public final class Owner {
        fileprivate let current: () -> Bool
        fileprivate var bound = false
        fileprivate var offered = false
        fileprivate var originalBinding: UUID?

        /// Native source binds before the terminal is offered; an old echo
        /// cannot bless a new enrollment after decoding has already finished.
        func bindOriginal() -> UUID? {
            dispatchPrecondition(condition: .onQueue(.main))
            guard !offered, originalBinding == nil, current() else { return nil }
            let token = UUID()
            originalBinding = token
            return token
        }

        public init(current: @escaping () -> Bool) {
            self.current = current
        }
    }

    /// An exact consumed bridge echo, not evidence of file permission or a SQLite commit.
    public final class Delivery {
        fileprivate let request: String
        fileprivate let account: String
        fileprivate let owner: Owner
        fileprivate let originalBinding: UUID?

        fileprivate init(request: String, account: String, owner: Owner) {
            self.request = request
            self.account = account
            self.owner = owner
            originalBinding = owner.originalBinding
        }

        func belongs(to owner: Owner, request: String, account: String, original: UUID) -> Bool {
            self.owner === owner && self.request == request && self.account == account &&
                originalBinding == original && owner.current()
        }
    }

    private struct Entry {
        let request: String
        let account: String
        weak var emitter: AnyObject?
        let owner: Owner
        var receipt: UUID?
    }

    /// Only one still-owned mounted photo terminal may wait for its local echo.
    private var entry: Entry?

    public init() {}

    public static func acceptsRequestID(_ request: String) -> Bool {
        request.utf8.count == 44 && request.hasPrefix("photo-reply:") &&
            request.dropFirst(12).utf8.allSatisfy { (48 ... 57).contains($0) || (97 ... 102).contains($0) }
    }

    public func bind(request: String, account: String, emitter: AnyObject, owner: Owner) -> Bool {
        dispatchPrecondition(condition: .onQueue(.main))
        guard Self.acceptsRequestID(request), !owner.bound, owner.current() else { return false }
        owner.bound = true
        entry = Entry(request: request, account: account, emitter: emitter, owner: owner)
        return true
    }

    public func offer(request: String, emitter: AnyObject, owner: Owner) -> String? {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let old = entry, old.request == request, old.emitter === emitter,
              old.owner === owner, old.owner.current(), old.receipt == nil
        else { return nil }
        let receipt = UUID()
        owner.offered = true
        entry?.receipt = receipt
        return receipt.uuidString.lowercased()
    }

    public func consume(request: String, receipt: String, emitter: AnyObject) -> Bool {
        takeCurrent(request: request, receipt: receipt, emitter: emitter) != nil
    }

    /// An opt-in native owner may consume the same receipt as a typed delivery
    /// witness. The ordinary bridge path does not create or return this value.
    public func consumeDelivery(request: String, receipt: String, emitter: AnyObject) -> Delivery? {
        guard let old = takeCurrent(request: request, receipt: receipt, emitter: emitter) else { return nil }
        return Delivery(request: old.request, account: old.account, owner: old.owner)
    }

    private func takeCurrent(request: String, receipt: String, emitter: AnyObject) -> Entry? {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let old = entry, old.request == request, old.emitter === emitter,
              old.receipt?.uuidString.lowercased() == receipt
        else { return nil }
        entry = nil
        return old.owner.current() ? old : nil
    }

    public func retire(request: String? = nil, account: String? = nil, emitter: AnyObject? = nil, owner: Owner? = nil) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let old = entry,
              request == nil || old.request == request,
              account == nil || old.account == account,
              emitter == nil || old.emitter === emitter,
              owner == nil || old.owner === owner
        else { return }
        entry = nil
    }
}
