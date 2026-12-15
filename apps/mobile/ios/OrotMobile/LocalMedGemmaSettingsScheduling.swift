import UIKit

/// Download permission covers acquiring the fixed file only. The native
/// confirmation, storage preflight, verified preparation, and explicit model
/// selection remain separate from this build/device availability check.
enum LocalMedGemmaDownloadAdmission {
    enum Availability: Equatable {
        case eligible
        case setupDisabled
        case unsupportedTarget
        case runtimeUnavailable
    }

    static var availability: Availability {
        #if OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
            #if os(iOS) && arch(arm64) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst) && canImport(OrotLiteRTVerifiedLinkage)
                guard #available(iOS 17, *) else { return .unsupportedTarget }
                // This only admits the existing download/prepare flow. The signed archive
                // witness is not a prepared model, an ordinary owner, or a tool grant.
                return LocalMedGemmaSignedRuntimeAttestation.matchesEmbeddedABI ? .eligible : .runtimeUnavailable
            #else
                return .unsupportedTarget
            #endif
        #elseif OROT_LITERT_PRODUCT_SETUP
            #if os(iOS) && arch(arm64) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
                guard #available(iOS 17, *) else { return .unsupportedTarget }
                return LocalMedGemmaOrdinaryRuntime.linkedVerifiedV2 ? .eligible : .runtimeUnavailable
            #else
                return .unsupportedTarget
            #endif
        #else
            return .setupDisabled
        #endif
    }

    static var current: Bool {
        availability == .eligible && LocalMedGemmaPublisherTransfer.configuredArtifact != nil
    }

    static var preparationAdmitted: Bool {
        #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
            // This profile only selects an already prepared installation.
            false
        #elseif OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
            availability == .eligible
        #else
            true
        #endif
    }

    static var unavailableMessage: String? {
        switch availability {
        case .eligible:
            current ? nil : String(localized: "Model download is not configured for this build.")
        case .setupDisabled:
            String(localized: "Model download is not available in this build.")
        case .unsupportedTarget:
            String(localized: "This device cannot use the on-device MedGemma 2 download.")
        case .runtimeUnavailable:
            String(localized: "This build is missing the on-device runtime needed for MedGemma 2.")
        }
    }
}

/// Schedules an already-created read and surfaces the result only for that generation.
@MainActor
final class LocalMedGemmaInventorySchedule {
    private var inventory: Task<LocalPreparationState, Never>?
    private var generation = UUID()
    private var observers: [NSObjectProtocol] = []
    let foreground = LocalMedGemmaInventoryForeground()

    static func lookup(directory: URL) -> Task<LocalPreparationState, Never> {
        Task.detached(priority: .utility) { () -> LocalPreparationState in
            if Task.isCancelled {
                return .unavailable
            }
            if OrotLocalMedGemmaHasPreparedIdentity() {
                #if OROT_LITERT_TYPED_PRODUCT_ADMISSION
                    let runtimeReady = LocalMedGemmaOrdinaryRuntime.prepareTypedSelectionLinkageOffMain()
                    guard !Task.isCancelled else { return .unavailable }
                    guard runtimeReady else { return .preparedRuntimeUnavailable }
                #endif
                return .prepared
            }
            // Use the same read-only destination proof the transfer uses. An
            // occupied or untrusted slot is not a missing download.
            do {
                try LocalMedGemmaReceivedInventory.requireAvailableDestination(directory)
                return .noReceipt
            } catch LocalMedGemmaTransferError.alreadyReceived {
                return .received
            } catch {
                return .unavailable
            }
        }
    }

    func observe(
        _ lookup: Task<LocalPreparationState, Never>, window: UIWindow, scene: UIWindowScene,
        onInterrupted: @escaping @MainActor @Sendable () -> Void,
        deliver: @escaping @MainActor (LocalPreparationState) -> Void,
    ) {
        foreground.needsInventory = false
        let issued = generation
        inventory = lookup
        let center = NotificationCenter.default
        for (event, object) in [
            (UIApplication.protectedDataWillBecomeUnavailableNotification, UIApplication.shared as AnyObject),
            (UIWindow.didResignKeyNotification, window as AnyObject),
            (UIScene.willDeactivateNotification, scene as AnyObject),
        ] {
            observers.append(center.addObserver(forName: event, object: object, queue: .main) {
                [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.generation == issued else { return }
                    self.stop()
                    self.foreground.needsInventory = true
                    onInterrupted()
                }
            })
        }
        Task { @MainActor [weak self] in
            let found = await lookup.value
            guard let self, generation == issued else { return }
            stop()
            deliver(found)
        }
    }

    func stop() {
        generation = UUID()
        inventory?.cancel()
        inventory = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
    }
}

/// Delivers review timing events only; the creating control adjudicates them.
@MainActor
final class LocalMedGemmaReviewSchedule {
    private var timeout: DispatchWorkItem?
    private var keyWindowObserver: NSObjectProtocol?

    func start(
        window: UIWindow, ttl: TimeInterval?,
        onKeyLoss: @escaping @MainActor @Sendable () -> Void,
        onDeadline: @escaping @MainActor @Sendable () -> Void,
    ) {
        keyWindowObserver = NotificationCenter.default.addObserver(
            forName: UIWindow.didResignKeyNotification, object: window, queue: .main,
        ) { _ in
            // Observe the loss, not a later foreground sample that might already be active.
            MainActor.assumeIsolated { onKeyLoss() }
        }
        guard let ttl else { return }
        let timeout = DispatchWorkItem(block: onDeadline)
        self.timeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + ttl, execute: timeout)
    }

    func cancelDeadline() {
        timeout?.cancel()
    }

    func removeWindowObserver() {
        if let observer = keyWindowObserver {
            NotificationCenter.default.removeObserver(observer)
        }
    }
}

@MainActor
enum LocalMedGemmaSettingsLifecycle {
    static func observeProtection(in application: UIApplication) {
        if application.isProtectedDataAvailable {
            LocalMedGemmaSettingsRetirement.shared.observeProtectedDataAvailable()
        }
    }

    static func retire(_ scene: UIScene, in window: UIWindow?) {
        if let window, window.windowScene === scene {
            LocalMedGemmaSettingsRetirement.shared.retire(scene: scene, window: window)
        }
    }
}

/// A one-shot retry for a mounted control that could not perform its initial
/// read, or whose in-flight read was interrupted. Completed states stay cached.
@MainActor
final class LocalMedGemmaInventoryForeground: NSObject {
    private weak var window: UIWindow?
    private var refresh: (() -> Void)?
    var needsInventory = false

    func bind(window: UIWindow?, refresh: @escaping () -> Void) {
        NotificationCenter.default.removeObserver(self)
        needsInventory = false
        self.window = window
        self.refresh = refresh
        guard let window, let scene = window.windowScene else { return }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resume(_:)), name: UIScene.didActivateNotification, object: scene)
        center.addObserver(self, selector: #selector(resume(_:)), name: UIWindow.didBecomeKeyNotification, object: window)
        center.addObserver(self, selector: #selector(resume(_:)), name: UIApplication.protectedDataDidBecomeAvailableNotification, object: UIApplication.shared)
        center.addObserver(self, selector: #selector(resume(_:)), name: UIApplication.didBecomeActiveNotification, object: UIApplication.shared)
    }

    @objc private func resume(_: Notification) {
        guard needsInventory, let window, window.isKeyWindow,
              window.windowScene?.activationState == .foregroundActive,
              UIApplication.shared.applicationState == .active,
              UIApplication.shared.isProtectedDataAvailable
        else { return }
        needsInventory = false
        refresh?()
    }
}
