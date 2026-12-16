import React
import UIKit

/// Bound to this React runtime's already-published primary. No bridge method
/// accepts a body, path, SQL, presentation window or replacement database.
@objc(OrotSavedMemoryShare)
final class SavedMemoryShareModule: NSObject, RCTInvalidating {
    @objc weak var moduleRegistry: RCTModuleRegistry?
    private let lifetime = SavedMemoryShareLifetime()
    @MainActor private var sheet: SavedMemoryShareSheet?

    @objc static func requiresMainQueueSetup() -> Bool {
        false
    }

    /// Only mounted pages ask for capabilities. The JS caller holds an
    /// exclusive section for this short probe, not while the chooser is open.
    @objc(eligible:revision:resolver:rejecter:)
    func eligible(_ ids: [String], revision: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                  rejecter _: RCTPromiseRejectBlock)
    {
        guard !ids.isEmpty, ids.count <= 20, let moduleRegistry,
              let store = OrotCanonicalEncounterStore(moduleRegistry: moduleRegistry)
        else { resolve([]); return }
        resolve(ids.filter { id in
            store.withSavedMemory(id: id, revision: revision) { _ in true }
        })
    }

    /// Bind the actual row and protection generation before JS reopens the
    /// exact selected lineage. A later route cannot adopt the returned ticket.
    @objc(capture:revision:attachment:resolver:rejecter:)
    func capture(_ id: String, revision: String, attachment: String,
                 resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: RCTPromiseRejectBlock)
    {
        DispatchQueue.main.async {
            guard self.sheet == nil, !id.isEmpty, !attachment.isEmpty,
                  let registry = self.moduleRegistry,
                  let store = OrotCanonicalEncounterStore(moduleRegistry: registry),
                  let row = SavedMemoryShareAnchor.capture(id: id, attachment: attachment)
            else { resolve(nil); return }
            guard let token = self.lifetime.begin() else {
                row.removeFromSuperview()
                resolve(nil)
                return
            }
            self.sheet = SavedMemoryShareSheet(ticket: token, attachment: row, lifetime: self.lifetime) { inspect in
                store.withSavedMemory(id: id, revision: revision, inspect: inspect)
            }
            resolve(token)
        }
    }

    @objc(present:digest:resolver:rejecter:)
    func present(_ token: String, digest: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                 rejecter _: RCTPromiseRejectBlock)
    {
        DispatchQueue.main.async { [self] in
            guard let sheet, sheet.ticket == token, sheet.awaitingPresentation else {
                resolve("unavailable")
                return
            }
            sheet.present(digest: digest) { [weak self, weak sheet] result in
                if self?.sheet === sheet {
                    self?.sheet = nil
                }
                resolve(result)
            }
        }
    }

    @objc(retire:)
    func retire(_ ticket: String) -> NSNumber {
        // This synchronous bridge method must touch no UI on the JS thread.
        guard lifetime.end(ticket) else { return false }
        DispatchQueue.main.async {
            guard let sheet = self.sheet, sheet.ticket == ticket else { return }
            self.sheet = nil
            sheet.retire()
        }
        return true
    }

    @objc func invalidate() {
        lifetime.invalidate()
        DispatchQueue.main.async {
            let abandoned = self.sheet
            self.sheet = nil
            abandoned?.retire()
        }
    }
}
