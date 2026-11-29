import Foundation

/// Main-queue receipt state only. A returned echo proves bridge delivery, not authorization to retain media.
public final class PhotoTerminalReceiptGate {
    public final class Owner {
        fileprivate let current: () -> Bool
        fileprivate var bound = false

        public init(current: @escaping () -> Bool) {
            self.current = current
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
        entry?.receipt = receipt
        return receipt.uuidString.lowercased()
    }

    public func consume(request: String, receipt: String, emitter: AnyObject) -> Bool {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let old = entry, old.request == request, old.emitter === emitter,
              old.receipt?.uuidString.lowercased() == receipt
        else { return false }
        entry = nil
        return old.owner.current()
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
