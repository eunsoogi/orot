import Foundation
import React
import UIKit

/// React can request an existing native admission. Only the native bootstrap
/// may supply one, for this React runtime and the proven canonical connection.
@objc(OwnedColdPhotoDisplayModule)
final class OwnedColdPhotoDisplayModule: RCTEventEmitter {
    private static let retiredEvent = "OwnedColdPhotoDisplayRetired"
    private let gate = OwnedColdPhotoDisplayGate()
    let stockPhotoGate = OwnedPhotoStockGate()
    @MainActor var stockPhotoRuntime: OwnedSentPhotoStockRuntime?
    @MainActor private var canonicalOwner: OwnedSentPhotoCanonicalOwner?
    @MainActor private weak var pickerModule: MedicalDocumentImportModule?
    @MainActor private var loan: Loan?
    @MainActor private var opening: UUID?
    @MainActor private var retired = false
    @MainActor var isPhotoRuntimeRetired: Bool {
        retired
    }

    @MainActor
    private final class Loan {
        struct Read {
            let id: UUID
            var task: Task<Void, Never>?
            var retainedBytes = 0
        }

        let token = UUID()
        let display: OwnedSentPhotoCanonicalOwner.Display
        let mounted: @MainActor () -> Bool
        var reads: [String: Read] = [:]
        var stopObserving: (() -> Void)?

        init(display: OwnedSentPhotoCanonicalOwner.Display, mounted: @escaping @MainActor () -> Bool) {
            self.display = display
            self.mounted = mounted
        }

        var current: Bool {
            mounted() && display.workerCurrent() && display.enrollment.current()
        }
    }

    override static func requiresMainQueueSetup() -> Bool {
        true
    }

    override var methodQueue: DispatchQueue! {
        DispatchQueue.main
    }

    override func supportedEvents() -> [String]! {
        [Self.retiredEvent]
    }

    @MainActor
    func installCanonicalOwner(_ owner: OwnedSentPhotoCanonicalOwner, picker: MedicalDocumentImportModule) {
        guard !retired else { return }
        retireCanonicalOwner()
        canonicalOwner = owner
        pickerModule = picker
        picker.conversationPhotoOwner = owner
    }

    @MainActor
    func retireCanonicalOwner() {
        pickerModule?.conversationPhotoOwner = nil
        pickerModule = nil
        canonicalOwner = nil
        retireLoan()
    }

    @objc(openOwnedColdPhotoDisplay:resolver:rejecter:)
    func openOwnedColdPhotoDisplay(
        _ logicalGeneration: String, resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: RCTPromiseRejectBlock,
    ) {
        Task { @MainActor [self] in
            if let stock = stockRuntime() {
                stock.resumeCleanup()
                await stock.installIfNeeded()
            }
            guard let logical = UUID(uuidString: logicalGeneration),
                  let owner = canonicalOwner, !retired,
                  let mounted = ConversationPhotoRouteOwner.shared.captureCurrentAttachment(for: logical)
            else { resolve(nil); return }
            retireLoan()
            let attempt = UUID()
            opening = attempt
            defer {
                if opening == attempt {
                    opening = nil
                }
            }
            guard let display = await owner.openDisplay(logical), opening == attempt, mounted(),
                  !display.sessionID.isEmpty, display.sessionVersion >= 0, display.generation >= 0
            else { resolve(nil); return }
            let next = Loan(display: display, mounted: mounted)
            guard next.current else { resolve(nil); return }
            loan = next
            gate.install(.init(token: next.token, current: display.workerCurrent, admits: display.admits))
            let token = next.token
            let stop = display.observeLoss { [weak self] in
                self?.retireLoan(token: token)
            }
            guard loan === next else { stop(); resolve(nil); return }
            next.stopObserving = stop
            guard next.current else { retireLoan(token: token); resolve(nil); return }
            resolve(token.uuidString.lowercased())
        }
    }

    @objc(isOwnedColdPhotoDisplayCurrent:)
    func isOwnedColdPhotoDisplayCurrent(_ rawToken: String) -> NSNumber {
        NSNumber(value: UUID(uuidString: rawToken).map { gate.allows($0) } ?? false)
    }

    @objc(admitsOwnedColdPhotoReply:replyId:)
    func admitsOwnedColdPhotoReply(_ rawToken: String, replyId: String) -> NSNumber {
        NSNumber(value: UUID(uuidString: rawToken).map { gate.allows($0, reply: replyId) } ?? false)
    }

    @objc(readOwnedColdPhotoReply:replyId:resolver:rejecter:)
    func readOwnedColdPhotoReply(
        _ rawToken: String, replyId: String, resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter _: RCTPromiseRejectBlock,
    ) {
        MainActor.assumeIsolated {
            guard let token = UUID(uuidString: rawToken), let loan, loan.token == token,
                  loan.current, gate.allows(token, reply: replyId), loan.reads[replyId] == nil
            else { resolve(nil); return }
            let readID = UUID()
            loan.reads[replyId] = .init(id: readID)
            loan.reads[replyId]?.task = Task { @MainActor in
                await read(replyId, id: readID, loan: loan, resolve: resolve)
            }
        }
    }

    @MainActor
    private func read(_ reply: String, id: UUID, loan captured: Loan, resolve: RCTPromiseResolveBlock) async {
        var published = false
        defer {
            if !published {
                if captured.reads[reply]?.id == id {
                    captured.reads.removeValue(forKey: reply)
                }
                resolve(nil)
            }
        }
        func current() -> Bool {
            loan === captured && captured.reads[reply]?.id == id && !Task.isCancelled &&
                captured.current && gate.allows(captured.token, reply: reply)
        }
        let display = captured.display
        guard current(), let intent = await display.committed(reply),
              display.owns(intent, reply: reply), current()
        else { return }
        let owner = OwnedSentPhotoColdRead.Owner(
            current: current, workerCurrent: display.workerCurrent,
            confirmCommitted: { exact in
                guard current(), let latest = await display.committed(reply) else { return false }
                return latest == exact && current()
            },
        )
        let enrollment = display.enrollment
        _ = await OwnedSentPhotoColdRead.present(
            intent, owner: owner, device: enrollment.device, enrollment: enrollment.binding, selected: enrollment.selected,
        ) { images in
            // Limit outstanding projections across the entire native loan.
            let size = images.reduce(0) { $0 + $1.count }
            let retained = captured.reads.values.reduce(0) { $0 + $1.retainedBytes }
            guard current(), size > 0, size + retained <= 4 * 1024 * 1024 else { return }
            let jpegs = images.map { $0.base64EncodedString() }
            guard current() else { return }
            captured.reads[reply]?.retainedBytes = size
            captured.reads[reply]?.task = nil
            published = true
            resolve(["token": captured.token.uuidString.lowercased(), "replyId": reply, "jpegs": jpegs])
        }
    }

    @objc(releaseOwnedColdPhotoReply:replyId:)
    func releaseOwnedColdPhotoReply(_ rawToken: String, replyId: String) {
        MainActor.assumeIsolated {
            guard let loan, loan.token == UUID(uuidString: rawToken) else { return }
            loan.reads.removeValue(forKey: replyId)?.task?.cancel()
        }
    }

    @objc(closeOwnedColdPhotoDisplay:)
    func closeOwnedColdPhotoDisplay(_ rawToken: String) {
        MainActor.assumeIsolated {
            if let token = UUID(uuidString: rawToken) {
                retireLoan(token: token)
            }
        }
    }

    @MainActor
    private func retireLoan(token: UUID? = nil) {
        if let token, loan?.token != token {
            return
        }
        opening = nil
        guard let previous = loan else { return }
        loan = nil
        gate.retire(previous.token)
        for read in previous.reads.values {
            read.task?.cancel()
        }
        previous.reads.removeAll()
        previous.stopObserving?()
        sendEvent(withName: Self.retiredEvent, body: previous.token.uuidString.lowercased())
    }

    override func invalidate() {
        MainActor.assumeIsolated {
            retired = true
            stockPhotoRuntime?.invalidate()
            stockPhotoRuntime = nil
            retireCanonicalOwner()
        }
        super.invalidate()
    }
}
