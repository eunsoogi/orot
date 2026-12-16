import CryptoKit
import Foundation

/// Simulate the synchronous platform callbacks without presenting any UI or
/// opening app data. Both checkpoints execute the shipping access gate.
@MainActor
private final class Selection {
    let owner = SavedMemoryShareLifetime()
    private(set) var reads = 0
    private(set) var starts = 0
    var attached = true
    var protected = true
    var generation = 1
    var body: String? = "합성 제목\nSynthetic content\nsecond line"
    var beforeInspect: (() -> Void)?
    var afterInspect: (() -> Void)?

    func make(_ token: String) -> SavedMemoryShareAccess {
        let expected = SHA256.hash(data: Data((body ?? "").utf8))
            .map { String(format: "%02x", $0) }.joined()
        let selected = generation
        return SavedMemoryShareAccess(
            lifetime: owner,
            token: token,
            digest: expected,
            current: { self.attached && self.protected && selected == self.generation },
            read: { inspect in
                self.reads += 1
                self.beforeInspect?()
                guard let value = self.body else { return false }
                let accepted = inspect(value)
                self.afterInspect?()
                return accepted && self.protected
            },
        )
    }

    func start() -> Bool {
        starts += 1
        return true
    }
}

@main
enum SavedMemoryShareAccessHostRegression {
    @MainActor static func main() {
        let selection = Selection()
        let first = selection.owner.begin()!
        let pending = selection.make(first)
        precondition(selection.owner.begin() == nil)
        // Callback order: before start, synchronously inside start, after
        // start returns but before UIKit confirms, then after confirmation.
        precondition(pending.item() == nil && selection.reads == 0)
        precondition(!pending.confirmPresentation())
        var nested: String? = "unset"
        precondition(pending.present {
            nested = pending.item()
            return selection.start()
        })
        precondition(nested == nil && selection.reads == 1)
        precondition(!pending.present(selection.start))
        precondition(selection.starts == 1 && selection.reads == 1)
        // A started chooser is not a confirmed one: no read, attempt kept.
        precondition(pending.item() == nil && selection.reads == 1 && !pending.delivered)
        precondition(selection.owner.whileCurrent(first) { true })
        precondition(pending.confirmPresentation() && !pending.confirmPresentation())
        precondition(selection.reads == 1)
        // A request re-entering the primary read is declined without a read.
        nested = "unset"
        selection.beforeInspect = { nested = pending.item() }
        precondition(pending.item() == selection.body && nested == nil)
        selection.beforeInspect = nil
        precondition(pending.delivered && selection.reads == 2)
        precondition(pending.item() == selection.body)
        precondition(selection.reads == 3)
        selection.body = "replacement"
        precondition(pending.item() == nil && selection.reads == 4)
        selection.body = "합성 제목\nSynthetic content\nsecond line"
        precondition(pending.item() == nil)

        let cancelled = selection.owner.begin()!
        let cancelledSheet = selection.make(cancelled)
        precondition(cancelledSheet.present(selection.start))
        precondition(selection.owner.end(cancelled))
        let fresh = selection.owner.begin()!
        precondition(!selection.owner.end(cancelled))
        let retry = selection.make(fresh)
        precondition(retry.present(selection.start))
        // A cancelled attempt is never revived by a late UIKit confirmation.
        precondition(!cancelledSheet.confirmPresentation())
        precondition(retry.confirmPresentation())
        precondition(cancelledSheet.item() == nil && !cancelledSheet.delivered)
        precondition(retry.item() == selection.body)
        selection.owner.invalidate()
        precondition(retry.item() == nil && selection.owner.begin() == nil)

        for atDelivery in [false, true] {
            for change in ["delete", "correct", "detach", "lock", "unlock", "retire", "duringRead", "afterRead"] {
                let source = Selection()
                let token = source.owner.begin()!
                let access = source.make(token)
                if atDelivery {
                    precondition(access.present(source.start) && access.confirmPresentation())
                }
                switch change {
                case "delete": source.body = nil
                case "correct": source.body = "Different synthetic correction"
                case "detach": source.attached = false
                case "lock": source.protected = false
                case "unlock": source.generation += 1
                case "retire": source.owner.end(token)
                case "duringRead": source.beforeInspect = { source.owner.end(token) }
                default: source.afterInspect = { source.protected = false }
                }
                if !atDelivery {
                    precondition(!access.present(source.start))
                    if change != "afterRead" {
                        precondition(source.starts == 0)
                    }
                    precondition(!access.confirmPresentation())
                }
                precondition(access.item() == nil && !access.delivered)
                source.beforeInspect = nil
                source.afterInspect = nil
                source.protected = true
                source.attached = true
                // Previously failed access cannot be reauthorized by restoration.
                precondition(!access.confirmPresentation() && access.item() == nil)
                precondition(source.owner.begin() != nil)
            }
        }
        for change in ["detach", "lock", "unlock", "retire"] {
            let source = Selection()
            let token = source.owner.begin()!
            let access = source.make(token)
            precondition(access.present(source.start) && source.reads == 1)
            switch change {
            case "detach": source.attached = false
            case "lock": source.protected = false
            case "unlock": source.generation += 1
            default: source.owner.end(token)
            }
            precondition(!access.confirmPresentation() && source.reads == 1)
            source.attached = true
            source.protected = true
            precondition(!access.confirmPresentation() && access.item() == nil && source.reads == 1)
            precondition(source.owner.begin() != nil)
        }
        print("Saved Memory native presentation and item-delivery checks passed.")
    }
}
