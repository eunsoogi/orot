import UIKit

/// Stores only the work the protected native control has already admitted.
/// Start closures are synchronous and nonescaping; this type cannot acquire a credential or a binding.
@MainActor
final class LocalMedGemmaSettingsAcceptedWork<Review> {
    struct Hooks {
        let id: @MainActor (Review) -> UUID
        let isRetired: @MainActor (Review) -> Bool
        let mayReportPreflightFailure: @MainActor (Review) -> Bool
        let hasPublishedReceivedBytes: @MainActor (Review) -> Bool
        let isCurrent: @MainActor (Review) -> Bool
        let retire: @MainActor (Review) -> Void
        let release: @MainActor (Review) -> Void
        let display: @MainActor (LocalPreparationState) -> Void
        let setStatus: @MainActor (String) -> Void
        let setActionTitle: @MainActor (String) -> Void
    }

    private let hooks: Hooks
    private(set) var active: (review: Review, transfer: LocalMedGemmaArtifactTransfer)?
    private(set) var preparing: (review: Review, worker: Task<Int32, Never>)?
    private var preparationPresentation = LocalMedGemmaPreparationPresentation()

    init(hooks: Hooks) {
        self.hooks = hooks
    }

    func startDownload(
        _ work: Review, begin: (@escaping @Sendable (LocalMedGemmaArtifactTransfer.Event) -> Void) throws
            -> LocalMedGemmaArtifactTransfer,
    ) {
        let id = hooks.id(work)
        guard hooks.isCurrent(work), !hooks.isRetired(work) else { hooks.release(work); return }
        guard checkCapacity(work, includesDownload: true) else { return }
        do {
            let transfer = try begin { [weak self] event in
                Task { @MainActor [weak self] in self?.observed(event, id: id) }
            }
            guard hooks.isCurrent(work) else {
                transfer.cancel()
                hooks.release(work)
                return
            }
            active = (work, transfer)
            hooks.setActionTitle(String(localized: "Cancel download"))
            hooks.setStatus(String(localized: "Starting model download"))
        } catch LocalMedGemmaTransferError.alreadyReceived {
            guard hooks.isCurrent(work), hooks.mayReportPreflightFailure(work) else { hooks.release(work); return }
            hooks.display(.received)
            hooks.release(work)
        } catch LocalMedGemmaTransferError.destinationUnavailable {
            guard hooks.isCurrent(work), hooks.mayReportPreflightFailure(work) else { hooks.release(work); return }
            hooks.display(.unavailable)
            hooks.setStatus(String(localized: "Model storage is unavailable. No download was started."))
            hooks.release(work)
        } catch {
            if hooks.isCurrent(work) {
                hooks.setStatus(String(localized: "Unable to start the download"))
            }
            hooks.release(work)
        }
    }

    func startPreparation(_ work: Review, makeWorker: () -> Task<Int32, Never>) {
        guard hooks.isCurrent(work), !hooks.isRetired(work) else { hooks.release(work); return }
        guard checkCapacity(work, includesDownload: false) else { return }
        guard hooks.isCurrent(work), preparationPresentation.begin(hooks.id(work)) else { hooks.release(work); return }
        let worker = makeWorker()
        preparing = (work, worker)
        hooks.setActionTitle(String(localized: "Cancel preparation"))
        hooks.setStatus(String(localized: "Preparing the downloaded model on this device"))
        let id = hooks.id(work)
        Task { @MainActor [weak self] in
            let result = await worker.value
            self?.observedPreparation(result, id: id)
        }
    }

    private func checkCapacity(_ work: Review, includesDownload: Bool) -> Bool {
        let capacity = OrotLocalMedGemmaGetPreparationCapacity(includesDownload)
        guard capacity != Int32(OrotLocalMedGemmaCapacitySufficient) else { return true }
        defer { hooks.release(work) }
        guard hooks.isCurrent(work), !hooks.isRetired(work) else { return false }
        if capacity == Int32(OrotLocalMedGemmaCapacityInsufficient) {
            // A later tap should verify the destination before asking for
            // another transfer; an earlier publication may now be visible.
            if includesDownload {
                hooks.display(.recheck)
            }
            hooks.setStatus(includesDownload
                ? String(localized: "About 9.5 GB of free space is needed before download and preparation. No download was started.")
                : String(localized: "Preparation needs about 4.8 GB of additional free space. The downloaded file was kept."))
        } else {
            // Unknown capacity gets the existing explicit inventory recheck, not a space claim.
            hooks.display(.unavailable)
            if includesDownload {
                hooks.setStatus(String(localized: "Model storage is unavailable. No download was started."))
            }
        }
        return false
    }

    private func observedPreparation(_ result: Int32, id: UUID) {
        guard let preparing, hooks.id(preparing.review) == id else { return }
        self.preparing = nil
        let review = preparing.review
        defer { hooks.release(review) }
        let visibleAndCurrent = !hooks.isRetired(review) &&
            hooks.isCurrent(review)
        guard preparationPresentation.deliver(id, visibleAndCurrent: visibleAndCurrent)
        else { hooks.display(.recheck); return }
        switch result {
        case Int32(OrotLocalMedGemmaPrepareInstalled):
            hooks.display(.prepared)
        case Int32(OrotLocalMedGemmaPrepareNeedsRecheck):
            // Publication may already have won. Recheck the protected inventory
            // before offering either preparation or another download.
            showPreparationRecheck(String(localized: "Preparation may have finished. Check setup status. The model was not activated."))
        case Int32(OrotLocalMedGemmaPrepareStorageUnavailable):
            hooks.display(.unavailable)
        case Int32(OrotLocalMedGemmaPrepareLowSpace):
            hooks.display(.received)
            hooks.setStatus(String(localized: "Preparation needs about 4.8 GB of additional free space. The downloaded file was kept."))
        default:
            showPreparationRecheck(String(localized: "Preparation did not finish. Check setup status before trying again."))
        }
    }

    func cancelPreparation(_ id: UUID, displayOutcome: Bool = true) {
        guard let preparing, hooks.id(preparing.review) == id else { return }
        let mayDisplay = displayOutcome && hooks.isCurrent(preparing.review)
        self.preparing = nil
        _ = preparationPresentation.retire(id)
        hooks.retire(preparing.review)
        preparing.worker.cancel()
        hooks.release(preparing.review)
        guard mayDisplay else { return }
        showPreparationRecheck(String(localized: "Preparation stopped or was finishing. Check setup status to see what was saved."))
    }

    private func showPreparationRecheck(_ message: String) {
        hooks.display(.unavailable)
        hooks.setStatus(message)
    }

    private func observed(_ event: LocalMedGemmaArtifactTransfer.Event, id: UUID) {
        guard let active, hooks.id(active.review) == id, !hooks.isRetired(active.review) else { return }
        // React may be removing this view while a native delegate result is queued.
        guard hooks.isCurrent(active.review) else {
            if cancelExact(id) {
                hooks.display(.recheck)
            }
            return
        }
        switch event {
        case let .progress(written, expected):
            guard expected > 0, written >= 0, written <= expected else {
                hooks.setStatus(String(localized: "Downloading model. Progress is unavailable."))
                return
            }
            if written == expected {
                hooks.setStatus(String(localized: "Checking downloaded data before preparation."))
            } else {
                let fraction = min(Double(written) / Double(expected), 0.99)
                hooks.setStatus(fraction.formatted(.percent.precision(.fractionLength(0))))
            }
        case .received:
            hooks.release(active.review)
            self.active = nil
            hooks.display(.received)
        case let .failed(reason):
            hooks.release(active.review)
            self.active = nil
            switch reason {
            case .accessRequired:
                hooks.setStatus(String(localized: "This Hugging Face account does not have access to MedGemma 2. Review model access to open the official model page."))
                hooks.setActionTitle(String(localized: "Review model access"))
                return
            case .storageFull:
                hooks.setStatus(String(localized: "The download stopped because device storage is full. Free up space and try again."))
            default:
                hooks.setStatus(String(localized: "Download did not complete"))
            }
            hooks.setActionTitle(String(localized: "Download model"))
        }
    }

    func cancelExact(_ id: UUID) -> Bool {
        let matchesTransfer = active.map { hooks.id($0.review) == id } == true
        let matchesPreparation = preparing.map { hooks.id($0.review) == id } == true
        guard matchesTransfer || matchesPreparation else { return false }
        cancelTransfer(id, displayOutcome: false)
        cancelPreparation(id, displayOutcome: false)
        return true
    }

    func cancelTransfer(_ id: UUID, displayOutcome: Bool = true) {
        guard let active, hooks.id(active.review) == id else { return }
        let mayDisplay = displayOutcome && hooks.isCurrent(active.review)
        self.active = nil
        hooks.retire(active.review)
        active.transfer.cancel()
        hooks.release(active.review)
        // The owning view owns teardown/reentry and refreshes inventory.
        // A late callback must not paint either an old or a successor view.
        guard mayDisplay else { return }
        // An already-published atomic receipt wins over a later cancellation.
        let received = hooks.hasPublishedReceivedBytes(active.review)
        hooks.display(received ? .received : .noReceipt)
        if !received {
            hooks.setStatus(String(localized: "Download canceled. To try again, start a new download."))
        }
    }
}

@MainActor
enum LocalMedGemmaSettingsVisibleOwner {
    static func current(_ host: UIView, action: UIView, window: UIWindow, scene: UIWindowScene, root: UIViewController) -> Bool {
        let app = UIApplication.shared
        guard app.isProtectedDataAvailable, app.applicationState == .active,
              (app.delegate?.window ?? nil) === window,
              window.windowScene === scene, window.rootViewController === root,
              scene.activationState == .foregroundActive, window.isKeyWindow,
              host.window === window, action.window === window
        else { return false }
        var ancestor: UIView? = action
        while let view = ancestor {
            guard !view.isHidden, view.alpha > 0 else { return false }
            if view === window {
                return true
            }
            ancestor = view.superview
        }
        return false
    }
}

/// Runs preparation for an already-admitted native review binding only.
func localMedGemmaPrepareReceived(binding: LocalMedGemmaSettingsRetirement.Binding) -> Task<Int32, Never> {
    Task.detached(priority: .utility) { () -> Int32 in
        guard !Task.isCancelled, !binding.isRetired,
              let directory = try? LocalMedGemmaReceivedInventory.appDirectory(),
              let hold = LocalMedGemmaReceivedInventory.holdForExplicitNativeUse(directory, binding: binding),
              let ticket = hold.makeImportTicket()
        else { return Int32(OrotLocalMedGemmaPrepareRetired) }
        let (high, low) = ticket.parts
        return withExtendedLifetime(ticket) { OrotLocalMedGemmaPrepareReceived(high, low) }
    }
}
