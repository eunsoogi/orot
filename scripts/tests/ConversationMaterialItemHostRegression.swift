import Foundation
import SQLite3
import UIKit

/// A synthetic activity is registered on a real, unpresented UIKit controller.
/// Selection is driven locally. No service, pasteboard or share extension is used.
@MainActor
private final class LocalMaterialDestination: UIActivity {
    enum Change: String, CaseIterable {
        case unchanged, revokeOwner, replaceAnswer, reviseSource, cancel, foreignController
    }

    let store: MaterialStore
    let change: Change
    var ownsRow = true
    var selected = false
    var requests = 0
    var outcomes: [Bool] = []

    init(store: MaterialStore, change: Change) {
        self.store = store
        self.change = change
        super.init()
    }

    override var activityType: UIActivity.ActivityType? {
        UIActivity.ActivityType("local.synthetic.material")
    }

    func observe(_ controller: UIActivityViewController) {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(before), name: ConversationMaterialItem.willProvideItem, object: controller)
        center.addObserver(self, selector: #selector(after), name: ConversationMaterialItem.didProvideItem, object: controller)
    }

    /// Change only fixture state synchronously inside the concrete request.
    /// The real grant decides whether to return an item.
    @objc private func before(_ event: Notification) {
        precondition(selected && ownsRow && requests == 0 && outcomes.isEmpty)
        precondition(event.userInfo?.count == 1 && event.userInfo?["activityType"] as? String == activityType?.rawValue)
        precondition(store.reads == 2 && !store.inspecting)
        requests += 1
        switch change {
        case .unchanged: break
        case .revokeOwner: ownsRow = false
        case .replaceAnswer:
            store.change("UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','replacement') WHERE id='chosen'")
            precondition(sqlite3_changes(store.db) == 1)
        case .reviseSource:
            store.change("UPDATE source_records SET revision=revision+1 WHERE id='source'")
            precondition(sqlite3_changes(store.db) == 1)
        case .cancel, .foreignController: preconditionFailure("No live destination")
        }
    }

    @objc private func after(_ event: Notification) {
        precondition(requests == 1 && outcomes.isEmpty && !store.inspecting)
        precondition(event.userInfo?.count == 1)
        guard let provided = event.userInfo?["provided"] as? Bool else { preconditionFailure("Missing decision") }
        outcomes.append(provided)
    }
}

extension ConversationMaterialShareHostRegression {
    static func validateDestinationRequests() {
        for pattern in [false, true] {
            for change in LocalMaterialDestination.Change.allCases {
                let store = MaterialStore(pattern: pattern)
                let grant = issue(store)
                let destination = LocalMaterialDestination(store: store, change: change)
                weak var owner: UIActivityViewController?
                let source: UIActivityItemSource = ConversationMaterialItem(grant: grant) { controller in
                    owner === controller && destination.ownsRow
                }
                let controller = UIActivityViewController(activityItems: [source], applicationActivities: [destination])
                owner = controller
                destination.observe(controller)
                defer { NotificationCenter.default.removeObserver(destination) }
                let type = destination.activityType!
                func request(_ sender: UIActivityViewController) -> Any? {
                    source.activityViewController(sender, itemForActivityType: type)
                }
                present(grant, store) {
                    precondition(request(controller) == nil)
                }
                precondition(source.activityViewControllerPlaceholderItem(controller) as? String == "")
                precondition(source.activityViewController(controller, itemForActivityType: nil) == nil)
                precondition(destination.requests == 0 && store.reads == 2)
                if change == .cancel {
                    grant.retire()
                }
                destination.selected = change != .cancel
                let sender = change == .foreignController ? UIActivityViewController(activityItems: [""], applicationActivities: nil) : controller
                let result = request(sender)
                let authorized = change == .unchanged
                let requested = change != .cancel && change != .foreignController
                if authorized {
                    precondition(result as? String == "저장한 답변")
                    grant.retire()
                } else {
                    precondition(result == nil)
                }
                precondition(grant.delivered == authorized)
                let reads = store.reads
                precondition(reads == (requested && change != .revokeOwner ? 3 : 2))
                // Restoration and a repeated UIKit query cannot revive a refused offer.
                destination.ownsRow = true
                precondition(request(controller) == nil && store.reads == reads)
                precondition(destination.requests == (requested ? 1 : 0))
                precondition(destination.outcomes == (requested ? [authorized] : []))
                print("Item request pattern=\(pattern) change=\(change.rawValue) probes=\(destination.requests) reads=\(reads) provided=\(result != nil) retry=false")
            }
        }
    }
}
