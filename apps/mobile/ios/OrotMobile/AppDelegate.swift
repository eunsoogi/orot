import OSLog
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit
import UserNotifications

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow? {
        didSet {
            guard oldValue !== window else { return }
            dailyReportWindowGeneration = UUID()
            guard let oldValue else { return }
            LocalMedGemmaSettingsRetirement.shared.retire(window: oldValue)
            NotificationCenter.default.post(name: ConversationNativeSceneOwnership.windowReplaced, object: oldValue)
        }
    }

    private(set) var dailyReportWindowGeneration = UUID()
    var dailyReportProtectionAllowed: Bool {
        !encounterProtectionDenied
    }

    private var encounterProtectionGeneration = UUID()
    private var encounterProtectionDenied = false

    /// Local transcript review needs continuity, not a fresh Boolean after unlock.
    func currentEncounterProtectionGeneration(in application: UIApplication) -> String? {
        guard !encounterProtectionDenied, application.isProtectedDataAvailable,
              application.applicationState == .active
        else { return nil }
        return encounterProtectionGeneration.uuidString.lowercased()
    }

    /// Scene activation may precede UIApplication's active-state transition.
    /// The connection needs unlocked data; review requires the active scene.
    func refreshCanonicalStartupProtection(in application: UIApplication) {
        OrotSetCanonicalStartupProtected(!encounterProtectionDenied && application.isProtectedDataAvailable)
    }

    /// Keep Apple transcript admission closed while protected-data loss is in flight.
    func refreshAppleTranscriptProtection(in application: UIApplication) {
        OrotSetAppleTranscriptProtected(!encounterProtectionDenied && application.isProtectedDataAvailable)
    }

    func applicationProtectedDataWillBecomeUnavailable(_: UIApplication) {
        // Retire before consulting any window or depending on a React listener.
        LocalMedGemmaSettingsRetirement.shared.retireForProtectedDataLoss()
        OrotSetCanonicalStartupProtected(false)
        OrotSetAppleTranscriptProtected(false)
        encounterProtectionDenied = true
        encounterProtectionGeneration = UUID()
    }

    func applicationProtectedDataDidBecomeAvailable(_ application: UIApplication) {
        LocalMedGemmaSettingsLifecycle.observeProtection(in: application)
        encounterProtectionDenied = false
        OrotSetCanonicalStartupProtected(application.isProtectedDataAvailable && application.applicationState != .background)
        OrotSetAppleTranscriptProtected(application.isProtectedDataAvailable && application.applicationState == .active)
    }

    var reactNativeDelegate: ReactNativeDelegate?
    var reactNativeFactory: RCTReactNativeFactory?
    var launchOptions: [UIApplication.LaunchOptionsKey: Any]?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil,
    ) -> Bool {
        #if OROT_TESTS && OROT_PHYSICAL_BACKGROUND_ROUTING_TEST && !targetEnvironment(simulator)
            guard PhysicalConversationRoutingIsolation.permitsLaunch() else { return false }
        #endif
        self.launchOptions = launchOptions
        LocalMedGemmaSettingsLifecycle.observeProtection(in: application)
        // The bootstrap may begin before React's scene becomes active. The
        // DB needs unlocked data here; encounter dispatch separately requires
        // the active scene and its stronger route lifetime.
        OrotSetCanonicalStartupProtected(application.isProtectedDataAvailable && application.applicationState != .background)
        // Confirm that launch opt-in reached this process before the JS bridge starts.
        if let witness = ProcessDiagnosticWitness.current {
            witness.markLaunch()
            let diagnostics = Logger(subsystem: "com.orot.mobile", category: "provider-diagnostics")
            diagnostics.notice(
                "OROT_PROVIDER_DIAGNOSTIC layer=native feature=pipeline stage=launch_opt_in outcome=completed",
            )
        }
        #if OROT_TESTS && targetEnvironment(simulator)
            if TestFixtureCommand.runIfRequested() {
                return true
            }
            if !TestFixtureCommand.prepareIsolationIfRequested() {
                return true
            }
        #endif
        // Capture local reminder taps before React starts, including cold launches.
        // Registration alone never requests notification permission or starts AI work.
        UNUserNotificationCenter.current().delegate = AppointmentReminderDelivery.shared
        // iOS requires task handlers before launch ends. The handler only
        // signals JS; a backup needs the live JS-owned database.
        ICloudBackupScheduling.register()
        let delegate = ReactNativeDelegate()
        let factory = delegate.makeApplicationFactory()
        delegate.dependencyProvider = RCTAppDependencyProvider()
        reactNativeDelegate = delegate
        reactNativeFactory = factory

        return true
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    #if OROT_LITERT_TYPED_PRODUCT_ADMISSION || (OROT_LITERT_PRODUCT_SETUP && OROT_LITERT_PAIRED_CPU_V2_LINKED && OROT_LITERT_ORDINARY_TURN_OWNER) || (OROT_LITERT_SIGNED_ORDINARY_OWNER && OROT_LITERT_SIGNED_PRODUCT_SETUP && OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION)
        let localMedGemmaOrdinarySelection = LocalMedGemmaOrdinarySceneSelection()
    #endif
    var window: UIWindow?
    private var foregroundDiagnosticEpoch: UUID?

    #if OROT_TESTS
        /// The test probe observes current scene geometry without changing production orientation policy.
        @available(iOS 26.0, *)
        func windowScene(_ windowScene: UIWindowScene, didUpdateEffectiveGeometry _: UIWindowScene.Geometry) {
            guard UserDefaults.standard.string(forKey: "OROT_TEST_ROTATION_GEOMETRY_SESSION") != nil else { return }
            NavigationRotationProbe.shared.geometryChanged(windowScene)
        }
    #endif

    /// Change protection only; leave the real screen visible in the app switcher.
    func sceneWillResignActive(_ scene: UIScene) {
        LocalMedGemmaSettingsLifecycle.retire(scene, in: window)
        OrotSetAppleTranscriptProtected(false)
        foregroundDiagnosticEpoch = nil
        if NativeForegroundDiagnostics.enabled {
            NativeForegroundDiagnostics.observe(.resigning, window: window, scene: scene)
        }
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        LocalMedGemmaSettingsLifecycle.retire(scene, in: window)
        OrotSetAppleTranscriptProtected(false)
        OrotSetCanonicalStartupProtected(false)
        foregroundDiagnosticEpoch = nil
        if NativeForegroundDiagnostics.enabled {
            NativeForegroundDiagnostics.observe(.background, window: window, scene: scene)
        }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        LocalMedGemmaSettingsRetirement.shared.retire(disconnectedScene: scene)
        OrotSetAppleTranscriptProtected(false)
        foregroundDiagnosticEpoch = nil
    }

    /// Foreground reconciliation observes revoked permissions without prompting.
    func sceneDidBecomeActive(_ scene: UIScene) {
        let application = UIApplication.shared
        let appDelegate = application.delegate as? AppDelegate
        appDelegate?.refreshAppleTranscriptProtection(in: application)
        appDelegate?.refreshCanonicalStartupProtection(in: application)
        if NativeForegroundDiagnostics.enabled {
            NativeForegroundDiagnostics.observe(.active, window: window, scene: scene)
            let epoch = UUID()
            foregroundDiagnosticEpoch = epoch
            // Neither pass forces layout or represents a presented frame.
            DispatchQueue.main.async { [weak self, weak window = self.window, weak scene] in
                guard let self else {
                    NativeForegroundDiagnostics.skipped(.nextMainTurn, reason: .missingOrReplaced)
                    return
                }
                observeForeground(.nextMainTurn, epoch: epoch, window: window, scene: scene)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(250)) { [weak self, weak window = self.window, weak scene] in
                guard let self else {
                    NativeForegroundDiagnostics.skipped(.later, reason: .missingOrReplaced)
                    return
                }
                observeForeground(.later, epoch: epoch, window: window, scene: scene)
            }
        }
        Task { _ = await DailyReminderNotifications.shared.reconcile() }
    }

    private func observeForeground(_ phase: NativeForegroundDiagnostics.Phase, epoch: UUID, window: UIWindow?, scene: UIScene?) {
        guard epoch == foregroundDiagnosticEpoch else {
            NativeForegroundDiagnostics.skipped(phase, reason: .inactiveOrReplaced)
            return
        }
        guard let window, let scene, self.window === window, window.windowScene === scene else {
            NativeForegroundDiagnostics.skipped(phase, reason: .missingOrReplaced)
            return
        }
        guard scene.activationState == .foregroundActive else {
            NativeForegroundDiagnostics.skipped(phase, reason: .inactiveOrReplaced)
            return
        }
        NativeForegroundDiagnostics.observe(phase, window: window, scene: scene)
    }

    func scene(
        _ scene: UIScene,
        willConnectTo _: UISceneSession,
        options: UIScene.ConnectionOptions,
    ) {
        guard
            let windowScene = scene as? UIWindowScene,
            let appDelegate = UIApplication.shared.delegate as? AppDelegate,
            let factory = appDelegate.reactNativeFactory
        else {
            return
        }

        // Capture cold URLs before React starts; the inbox stores validated root descriptors only.
        options.urlContexts.forEach { RootURLInbox.shared.receive($0.url) }
        let window: UIWindow
        #if OROT_TESTS
            if let run = VisitQuestionInputGate.session() {
                window = VisitQuestionInputObservationWindow(windowScene: windowScene, run: run)
            } else if let run = EncounterInputGate.session() {
                window = EncounterInputObservationWindow(windowScene: windowScene, run: run)
            } else {
                window = UIWindow(windowScene: windowScene)
            }
        #else
            window = UIWindow(windowScene: windowScene)
        #endif
        // Resolve the app-only preference before the first React or UIKit surface is visible.
        window.overrideUserInterfaceStyle = switch UserDefaults.standard.string(forKey: "orot.app.display-mode.v1") {
        case "light":
            .light
        case "dark":
            .dark
        default:
            .unspecified
        }
        // The unpainted React region uses the native canvas; the app switcher has no cover.
        window.backgroundColor = .systemBackground
        self.window = window
        appDelegate.window = window

        factory.startReactNative(
            withModuleName: "Orot",
            in: window,
            launchOptions: appDelegate.launchOptions,
        )
    }

    func scene(_: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        contexts.forEach { RootURLInbox.shared.receive($0.url) }
    }
}
