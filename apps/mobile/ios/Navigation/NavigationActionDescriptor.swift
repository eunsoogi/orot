import UIKit

/// Decodes the React Native toolbar payload and supplies defaults for optional action flags.
struct NavigationActionDescriptor: Equatable {
    let id: String
    let label: String
    let accessibilityLabel: String
    /// Optional VoiceOver hint; nil keeps UIKit's default of no hint.
    let accessibilityHint: String?
    let testID: String
    let systemImageName: String?
    let disabled: Bool
    /// The whole group is briefly blocked, as during a page transition, but this action is available.
    let paused: Bool
    let busy: Bool
    let primary: Bool
    /// Danger tone and Duo rail slot ("default", "top" or "bottom") from the page action.
    let destructive: Bool
    let railAnchor: String
    let selected: Bool
    let rootTab: Bool
    let clearChrome: Bool
    let showsTitleWithSystemImage: Bool
    let titleBelowImage: Bool
    let layoutWidth: CGFloat?

    /// A pause must not flash every button; only an action that cannot be used looks unavailable.
    var appearsUnavailable: Bool {
        disabled && !paused
    }

    init?(_ value: Any) {
        guard
            let payload = value as? [String: Any],
            let id = payload["id"] as? String,
            let label = payload["label"] as? String,
            let accessibilityLabel = payload["accessibilityLabel"] as? String,
            let testID = payload["testID"] as? String
        else {
            return nil
        }

        self.id = id
        self.label = label
        self.accessibilityLabel = accessibilityLabel
        accessibilityHint = (payload["accessibilityHint"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.testID = testID
        systemImageName = payload["systemImageName"] as? String
        disabled = payload["disabled"] as? Bool ?? false
        paused = payload["paused"] as? Bool ?? false
        busy = payload["busy"] as? Bool ?? false
        primary = payload["primary"] as? Bool ?? false
        destructive = payload["destructive"] as? Bool ?? false
        railAnchor = payload["railAnchor"] as? String ?? "default"
        selected = payload["selected"] as? Bool ?? false
        rootTab = payload["rootTab"] as? Bool ?? false
        clearChrome = payload["clearChrome"] as? Bool ?? false
        showsTitleWithSystemImage = payload["showsTitleWithSystemImage"] as? Bool ?? false
        titleBelowImage = payload["titleBelowImage"] as? Bool ?? false
        layoutWidth = (payload["layoutWidth"] as? NSNumber).map { CGFloat(truncating: $0) }
    }
}
