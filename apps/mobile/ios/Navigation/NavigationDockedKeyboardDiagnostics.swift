import Foundation

/// Only launch-opted, bounded facts leave the keyboard owner; never its frame or identity.
struct NavigationDockedKeyboardDiagnostics {
    static let enabled = ProcessInfo.processInfo.arguments.contains("-OROT_CONVERSATION_KEYBOARD_DIAGNOSTICS")
    private static let launchBudget = LaunchBudget()
    private var seen: [String: String] = [:]
    private var remaining = 24

    mutating func observe(_ stage: String, _ outcome: String) {
        guard Self.enabled, remaining > 0, seen[stage] != outcome, Self.launchBudget.consume()
        else { return }
        seen[stage] = outcome
        remaining -= 1
        NSLog("OROT_CONVERSATION_KEYBOARD stage=%@ outcome=%@", stage, outcome)
    }

    static func addingFlag(to constants: [AnyHashable: Any]) -> [AnyHashable: Any] {
        var values = constants
        values["conversationKeyboardEnabled"] = enabled
        return values
    }

    static func reportJS(_ feature: String, _ stage: String, _ outcome: String) -> Bool {
        guard feature == "navigation", stage == "conversation_keyboard_clip" else { return false }
        if enabled, ["no-native-frame", "clipped", "already-above", "disjoint", "collapsed"].contains(outcome),
           launchBudget.consume()
        {
            NSLog("OROT_CONVERSATION_KEYBOARD stage=clip outcome=%@", outcome)
        }
        return true
    }

    private final class LaunchBudget: @unchecked Sendable {
        private let lock = NSLock()
        private var remaining = 48

        func consume() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard remaining > 0 else { return false }
            remaining -= 1
            return true
        }
    }
}
