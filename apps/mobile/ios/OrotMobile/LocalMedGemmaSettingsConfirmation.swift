import UIKit

/// A fixed preparation control. React may host it but cannot approve or redeem
/// an intent, set its content, or obtain a provider or download handle.
final class LocalMedGemmaSettingsControl: UIView {
    private let bridge: LocalMedGemmaSettingsRetirement.Bridge
    let retirement = LocalMedGemmaSettingsRetirement.shared
    let presentation = LocalMedGemmaSettingsStatus()
    private let inventory = LocalMedGemmaInventorySchedule()
    private var state: LocalPreparationState = .unavailable
    var showsDownloadOffer: Bool {
        state == .noReceipt
    }

    var preparedForStandardChoice: Bool {
        state == .prepared
    }

    private var pending: Review?
    var authenticating: (Review, LocalMedGemmaHuggingFaceOAuth)?
    lazy var accepted = LocalMedGemmaSettingsAcceptedWork<Review>(hooks: .init(
        id: { $0.context.id }, isRetired: { $0.context.binding.isRetired },
        mayReportPreflightFailure: { $0.context.binding.mayReportPreflightFailure },
        hasPublishedReceivedBytes: { $0.context.binding.hasPublishedReceivedBytes },
        isCurrent: { [weak self] in
            self?.retirement.owns($0.context.binding) == true &&
                self?.isCurrent(window: $0.context.anchor.window, scene: $0.context.scene, root: $0.context.root) == true
        },
        retire: { [weak self] in self?.retirement.retire(binding: $0.context.binding) },
        release: { [weak self] in self?.release($0) },
        display: { [weak self] in self?.display($0) },
        setStatus: { [weak self] in self?.presentation.setStatus($0) },
        setActionTitle: { [weak self] in self?.presentation.setActionTitle($0) },
    ))
    typealias Review = LocalMedGemmaSettingsReview

    init(bridge: LocalMedGemmaSettingsRetirement.Bridge) {
        self.bridge = bridge
        super.init(frame: .zero)
        display(.unavailable)
        presentation.install(in: self, preparedUnavailable: { [weak self] in
            self?.display(.unavailable)
        }) { button in
            button.addTarget(self, action: #selector(reviewSetup), for: .touchUpInside)
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("Must be created by the native settings host")
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        if newWindow !== window {
            cancelCurrent()
        }
        super.willMove(toWindow: newWindow)
    }

    override func willMove(toSuperview newSuperview: UIView?) {
        if newSuperview !== superview {
            cancelCurrent()
        }
        super.willMove(toSuperview: newSuperview)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil {
            LocalMedGemmaStandardSettingsHost.mount(self)
        }
        inventory.foreground.bind(window: window) { [weak self] in self?.refreshPreparationState() }
        refreshPreparationState()
    }

    private func refreshPreparationState() {
        inventory.stop()
        guard authenticating == nil, pending == nil, accepted.active == nil, accepted.preparing == nil else { return }
        guard let window, let scene = window.windowScene, let root = window.rootViewController,
              UIApplication.shared.isProtectedDataAvailable, UIApplication.shared.applicationState == .active,
              scene.activationState == .foregroundActive, window.isKeyWindow
        else { inventory.foreground.needsInventory = true; display(.unavailable); return }
        guard let directory = try? LocalMedGemmaReceivedInventory.appDirectory() else { display(.unavailable); return }
        display(.checking)
        inventory.observe(LocalMedGemmaInventorySchedule.lookup(directory: directory), window: window, scene: scene, onInterrupted: { [weak self] in
            self?.display(.unavailable)
        }) {
            [weak self, weak window, weak scene, weak root] found in
            guard let self, authenticating == nil, pending == nil, accepted.active == nil, accepted.preparing == nil,
                  let window, self.window === window else { return }
            guard let scene, let root, isCurrent(window: window, scene: scene, root: root)
            else { display(.unavailable); return }
            display(found)
        }
    }

    /// Only this visible native tap can authorize download or begin the preparation review.
    @objc private func reviewSetup() {
        if let (work, _) = authenticating {
            retire(work.context.id); return
        }
        if let active = accepted.active {
            accepted.cancelTransfer(active.review.context.id); return
        }
        if let preparing = accepted.preparing {
            accepted.cancelPreparation(preparing.review.context.id); return
        }
        let intent: SetupIntent
        switch state {
        case .unavailable, .recheck, .preparedRuntimeUnavailable: refreshPreparationState(); return
        case .noReceipt where LocalMedGemmaDownloadAdmission.current: intent = .download
        case .received where LocalMedGemmaDownloadAdmission.preparationAdmitted: intent = .prepare
        case .checking, .prepared, .noReceipt, .received: return
        }
        guard pending == nil,
              let anchor = WindowPresentationAnchor.resolve(from: presentation.actionSource),
              let scene = anchor.window.windowScene,
              let root = anchor.window.rootViewController,
              isCurrent(window: anchor.window, scene: scene, root: root)
        else { return }

        let id = UUID()
        guard let binding = retirement.replace(
            bridge: bridge, scene: scene, window: anchor.window, cancel: { [weak self] in
                Task { @MainActor [weak self] in self?.retire(id) }
            },
        ), !binding.isRetired else { return }

        let ttl: TimeInterval = 120
        let sheet = LocalMedGemmaReviewSheetHandle.makeSetup(intent: intent) {
            [weak self] decision in self?.finish(id, decision: decision, dismiss: false)
        }
        let work = Review(.init(
            id: id, intent: intent, anchor: anchor, scene: scene, root: root, sheet: sheet,
            binding: binding, deadline: ProcessInfo.processInfo.systemUptime + ttl,
        ))
        work.schedule.start(
            window: anchor.window, ttl: ttl,
            onKeyLoss: { [weak self] in self?.retire(id) },
            onDeadline: { [weak self] in self?.finish(id, decision: nil, dismiss: true) },
        )
        pending = work
        anchor.present(sheet.controller) { [weak self, closeIfOwned = sheet.closeIfOwned] presented in
            guard let self, let pending, pending.context.id == id else {
                // UIKit may attach the old controller after its route was lost.
                closeIfOwned()
                return
            }
            guard presented, !pending.context.binding.isRetired else {
                finish(id, decision: nil, dismiss: true)
                return
            }
            pending.presented = true
        }
    }

    func isCurrent(window: UIWindow, scene: UIWindowScene, root: UIViewController) -> Bool {
        LocalMedGemmaSettingsVisibleOwner.current(self, action: presentation.actionSource, window: window, scene: scene, root: root)
    }

    private func isLiveReview(_ work: Review) -> Bool {
        guard let sheet = work.context.sheet else { return false }
        return work.presented && !work.context.binding.isRetired &&
            ProcessInfo.processInfo.systemUptime < work.context.deadline &&
            isCurrent(window: work.context.anchor.window, scene: work.context.scene, root: work.context.root) &&
            work.context.anchor.presentationRelationshipMatches(sheet.controller) &&
            work.context.anchor.presentedControllerSharesWindow(sheet.controller) &&
            work.context.anchor.presentationIsFrontmost(sheet.controller)
    }

    private func finish(_ id: UUID, decision: SetupDecision?, dismiss: Bool) {
        guard let work = pending, work.context.id == id else { return }
        let live = isLiveReview(work)
        work.context.sheet?.invalidateAuthorization()
        // Keep pending ownership and the retirement observer across dismissal.
        if live, work.context.intent == .download, decision == .download,
           let sheet = work.context.sheet
        {
            sheet.controller.dismiss(animated: true) { [weak self] in
                guard let self, pending?.context.id == id else { return }
                pending = nil
                work.schedule.cancelDeadline()
                let context = work.context
                guard retirement.owns(context.binding),
                      ProcessInfo.processInfo.systemUptime < context.deadline,
                      isCurrent(window: context.anchor.window, scene: context.scene, root: context.root)
                else { release(work); return }
                startDownload(work)
            }
            return
        }
        pending = nil
        work.schedule.cancelDeadline()
        if dismiss || decision == .download {
            work.context.sheet?.closeIfOwned()
        }
        if live, work.context.intent == .prepare, decision == .prepare,
           LocalMedGemmaDownloadAdmission.preparationAdmitted
        {
            startPreparation(work)
        } else {
            release(work)
        }
    }

    private func startPreparation(_ work: Review) {
        accepted.startPreparation(work) { localMedGemmaPrepareReceived(binding: work.context.binding) }
    }

    func retire(_ id: UUID, recheck: Bool = true) {
        finish(id, decision: nil, dismiss: true)
        cancelAuthentication(id, recheck: recheck)
        if accepted.cancelExact(id), recheck {
            display(.recheck)
        }
    }

    func display(_ state: LocalPreparationState) {
        let wasPrepared = preparedForStandardChoice
        self.state = state
        presentation.display(state)
        if wasPrepared != preparedForStandardChoice {
            LocalMedGemmaStandardSettingsHost.changed(self)
        }
    }

    @objc func bindLiteratureConsentSender(_ sender: LocalMedGemmaLiteratureConsentSender?) {
        presentation.setLiteratureConsentSender(sender)
    }

    private func cancelCurrent() {
        LocalMedGemmaStandardSettingsHost.retire(self)
        inventory.stop()
        presentation.retireLiteratureReview()
        if let id = pending?.context.id {
            retire(id, recheck: false)
        }
        if let (work, _) = authenticating {
            retire(work.context.id, recheck: false)
        }
        if let id = accepted.active?.review.context.id {
            retire(id, recheck: false)
        }
        if let id = accepted.preparing?.review.context.id {
            retire(id, recheck: false)
        }
        display(.unavailable)
    }
}
