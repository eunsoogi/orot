import Foundation

/// A completed response can still carry a function call that never finished.
/// `status` is optional on the item, so only an explicit value can reject a call.
struct ResponsesFunctionCallStatus {
    private var unfinishedCallIDs = Set<String>()

    /// An unfinished item is valid while the response can still end as incomplete or
    /// steered. Remember it instead of failing here, so that ending keeps its own reason.
    mutating func recordDone(_ item: [String: Any]?) {
        guard let item, item["type"] as? String == "function_call",
              let callID = item["call_id"] as? String,
              let status = item["status"], !Self.isCompleted(status)
        else { return }
        unfinishedCallIDs.insert(callID)
    }

    /// An omission is accepted unless the same stream already reported the call unfinished.
    func accepts(_ item: [String: Any], callID: String) -> Bool {
        guard let status = item["status"] else { return !unfinishedCallIDs.contains(callID) }
        return Self.isCompleted(status)
    }

    /// JSON `null` arrives as `NSNull`, so it is an explicit status and not an omission.
    private static func isCompleted(_ status: Any) -> Bool {
        status as? String == "completed"
    }
}
