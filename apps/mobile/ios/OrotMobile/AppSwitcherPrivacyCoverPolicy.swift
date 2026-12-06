import Foundation

/// Decides whether the app-switcher privacy cover is shown for one window scene.
///
/// iOS captures the multitasking snapshot from whatever the window draws while
/// the scene resigns active and again after it enters the background. The app
/// therefore hides private screen content behind a deliberate, branded cover
/// for that whole interval, and the cover is the only thing a snapshot can
/// show. The cover is presentation only: it never unmounts React content,
/// reloads data, or changes any protection or consent state, so an ordinary
/// return reveals the same retained screen.
///
/// The decision is kept free of UIKit so the lifecycle orders can be verified
/// on a host without a Simulator.
struct AppSwitcherPrivacyCoverPolicy: Equatable {
    enum Event: Equatable {
        /// Also covers in-app modals: an inactive switcher card can show them.
        /// Out-of-process system alerts still draw above the cover.
        case willResignActive
        case didEnterBackground
        case willEnterForeground
        case didBecomeActive
        case didDisconnect
    }

    private(set) var covered = false

    /// Applies one scene lifecycle callback and returns whether the cover must be shown.
    /// Callbacks may repeat or arrive without their usual partner, so every event
    /// is idempotent. Only foreground activation or disconnection reveals content:
    /// `willEnterForeground` alone keeps the cover because the scene can still be
    /// inactive, for example while the switcher is open.
    @discardableResult
    mutating func apply(_ event: Event) -> Bool {
        switch event {
        case .willResignActive, .didEnterBackground:
            // Neither the inactive switcher card nor the background snapshot
            // may contain private content.
            covered = true
        case .willEnterForeground:
            break
        case .didBecomeActive, .didDisconnect:
            covered = false
        }
        return covered
    }
}
