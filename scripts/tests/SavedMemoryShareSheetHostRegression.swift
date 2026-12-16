import CryptoKit
import Foundation
import UIKit

/// Only the mounted row and window transition are simulated. The shipping
/// sheet, access gate and activity source run on a real unpresented controller.
@MainActor
final class SavedMemoryShareAnchor {
    weak var presentation: WindowPresentationAnchor?
    var isAttached = true

    func anchor() -> WindowPresentationAnchor? {
        isAttached ? presentation : nil
    }

    func removeFromSuperview() {
        isAttached = false
    }
}

@MainActor
final class WindowPresentationAnchor {
    var isCurrent = true
    var relationship = false
    var sameWindow = false
    var controller: UIActivityViewController!
    var duringStart: (() -> Void)?
    var confirmation: ((Bool) -> Void)?

    func apply(to _: ActivityPresentation) -> Bool? {
        isCurrent
    }

    func present(_ presentation: ActivityPresentation, completion: @escaping (Bool) -> Void) {
        controller = presentation.controller
        confirmation = completion
        duringStart?()
    }

    func presentationRelationshipMatches(_ item: UIViewController) -> Bool {
        relationship && item === controller
    }

    func presentedControllerSharesWindow(_ item: UIViewController) -> Bool {
        sameWindow && item === controller
    }
}

@MainActor
private final class MemoryAttempt {
    static let latest = "합성 제목\n최신 정정본\n둘째 줄"
    let owner: SavedMemoryShareLifetime
    let token: String
    let presentation = WindowPresentationAnchor()
    let row = SavedMemoryShareAnchor()
    var body: String? = MemoryAttempt.latest
    var authorized = true
    var reads = 0
    var duringRead: (() -> Void)?
    var results: [String] = []
    var receipts: [String] = []
    lazy var sheet = SavedMemoryShareSheet(ticket: token, attachment: row, lifetime: owner) { [unowned self] inspect in
        reads += 1
        duringRead?()
        guard authorized, let body else { return false }
        return inspect(body)
    }

    init(_ owner: SavedMemoryShareLifetime = SavedMemoryShareLifetime()) {
        self.owner = owner
        token = owner.begin()!
        row.presentation = presentation
    }

    func request(_ type: UIActivity.ActivityType?, sender: UIActivityViewController? = nil) -> String? {
        let controller = sender ?? presentation.controller!
        return sheet.activityViewController(controller, itemForActivityType: type) as? String
    }

    var live: Bool {
        owner.whileCurrent(token) { true }
    }

    func begin(confirmDuringStart: Bool = false) {
        let digest = SHA256.hash(data: Data(Self.latest.utf8)).map { String(format: "%02x", $0) }.joined()
        presentation.duringStart = { [unowned self] in
            // A typed request can occur synchronously inside the primary read.
            guard request(.copyToPasteboard) == nil, live, reads == 1 else {
                print("Memory item request: typed discovery consumed the ticket or exposed content")
                exit(1)
            }
            if confirmDuringStart {
                presentation.relationship = true
                presentation.sameWindow = true
                presentation.confirmation?(true)
                precondition(request(.copyToPasteboard) == nil && live && reads == 1)
            }
        }
        // Before start no controller belongs to this attempt.
        let early = UIActivityViewController(activityItems: [""], applicationActivities: nil)
        precondition(request(.copyToPasteboard, sender: early) == nil && reads == 0 && live)
        sheet.present(digest: digest) { [unowned self] in results.append($0) }
        precondition(!sheet.awaitingPresentation && presentation.controller != nil)
        precondition(sheet.activityViewControllerPlaceholderItem(presentation.controller) as? String == "")
        precondition(request(nil) == nil)
        if !confirmDuringStart {
            precondition(request(.copyToPasteboard) == nil)
        }
        precondition(live && reads == 1 && row.isAttached && results.isEmpty)
    }

    func confirm() {
        presentation.relationship = true
        presentation.sameWindow = true
        // A relationship alone is insufficient before UIKit completes presentation.
        precondition(request(.copyToPasteboard) == nil && reads == 1 && live)
        presentation.confirmation?(true)
        precondition(live && results.isEmpty)
        let foreign = UIActivityViewController(activityItems: [""], applicationActivities: nil)
        precondition(request(.copyToPasteboard, sender: foreign) == nil)
        precondition(request(nil) == nil && reads == 1 && live)
    }

    func receive(_ type: UIActivity.ActivityType = UIActivity.ActivityType("local.synthetic.memory")) {
        if let value = request(type) {
            receipts.append(value)
        }
    }

    func complete(_ completed: Bool, expecting result: String) {
        let handler = presentation.controller.completionWithItemsHandler
        handler?(nil, completed, nil, nil)
        // A repeated UIKit completion or late confirmation never finishes twice.
        handler?(nil, !completed, nil, nil)
        presentation.confirmation?(true)
        precondition(results == [result] && !live && !row.isAttached)
        precondition(request(.copyToPasteboard) == nil)
    }
}

@main
@MainActor
enum SavedMemoryShareSheetHostRegression {
    static func main() {
        let first = MemoryAttempt()
        first.begin()
        first.confirm()
        // A second confirmation is ignored; a request re-entering the primary
        // read is declined without consuming the presented attempt.
        first.presentation.confirmation?(true)
        first.duringRead = { [unowned first] in
            precondition(first.request(.copyToPasteboard) == nil)
        }
        first.receive()
        first.duringRead = nil
        precondition(first.receipts == [MemoryAttempt.latest] && first.reads == 2 && first.live)
        first.complete(true, expecting: "completed")
        print("Memory item request: early discovery declined, exact receipts=1")

        let synchronous = MemoryAttempt()
        synchronous.begin(confirmDuringStart: true)
        synchronous.receive()
        precondition(synchronous.receipts == [MemoryAttempt.latest] && synchronous.reads == 2)
        synchronous.authorized = false
        synchronous.receive()
        precondition(synchronous.reads == 3 && !synchronous.live && synchronous.receipts.count == 1)
        synchronous.sheet.retire()
        precondition(synchronous.results == ["unavailable"])

        for afterConfirmation in [false, true] {
            let cancelled = MemoryAttempt()
            cancelled.begin()
            if afterConfirmation {
                cancelled.confirm()
            }
            cancelled.complete(false, expecting: "cancelled")
            let retry = MemoryAttempt(cancelled.owner)
            retry.begin()
            cancelled.presentation.confirmation?(true)
            precondition(cancelled.results == ["cancelled"] && cancelled.reads == 1)
            retry.confirm()
            retry.receive(.copyToPasteboard)
            precondition(retry.receipts == [MemoryAttempt.latest] && retry.reads == 2)
            retry.complete(true, expecting: "completed")
        }
        print("Memory item request: cancellation before and after confirmation, retry passed")

        let missing = MemoryAttempt()
        missing.begin()
        missing.confirm()
        missing.complete(true, expecting: "unavailable")
        for change in ["rejected", "row", "presenter", "window", "retired"] {
            let failed = MemoryAttempt()
            failed.begin()
            failed.presentation.relationship = change != "presenter"
            failed.presentation.sameWindow = change != "window"
            failed.row.isAttached = change != "row"
            if change == "retired" {
                failed.owner.end(failed.token)
            }
            failed.presentation.confirmation?(change != "rejected")
            failed.receive()
            precondition(failed.results == ["unavailable"] && !failed.live && failed.reads == 1 && failed.receipts.isEmpty)
        }
        print("Memory item request: invalid presentation and false completion rejected")
        for change in ["withdraw", "delete", "correct", "detach", "retire", "presenter", "window", "duringRead"] {
            let item = MemoryAttempt()
            item.begin()
            item.confirm()
            switch change {
            case "withdraw": item.authorized = false
            case "delete": item.body = nil
            case "correct": item.body = "나중에 변경된 정정"
            case "detach": item.row.isAttached = false
            case "retire": item.owner.end(item.token)
            case "presenter": item.presentation.relationship = false
            case "window": item.presentation.sameWindow = false
            default: item.duringRead = { [unowned item] in item.presentation.sameWindow = false }
            }
            item.receive()
            precondition(item.receipts.isEmpty && !item.live)
            item.authorized = true
            item.body = MemoryAttempt.latest
            item.row.isAttached = true
            item.presentation.relationship = true
            item.presentation.sameWindow = true
            item.duringRead = nil
            item.receive()
            precondition(item.receipts.isEmpty)
            item.complete(true, expecting: "unavailable")
            print("Memory item request: change=\(change) receipts=0")
        }
    }
}
