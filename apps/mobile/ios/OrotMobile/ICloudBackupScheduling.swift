import BackgroundTasks
import Foundation
import Network
import UIKit
import UserNotifications

/// Native support for automatic iCloud backups.
///
/// JavaScript owns the database connection that every backup exports, so it
/// also decides when to back up. Native code wakes it for the daily background
/// task, reports the conditions it decides on, keeps the app running while a
/// run started on leaving the app finishes, and keeps the secret-free status.
/// All task and window state is confined to the main thread.
enum ICloudBackupScheduling {
    static var taskIdentifier: String {
        "\(Bundle.main.bundleIdentifier ?? "com.orot.mobile").icloud-backup"
    }

    /// Posted with `"started"` or `"expired"` for the bridge's event.
    static let taskEvent = Notification.Name("OrotICloudBackupTask")

    private static var task: BGProcessingTask?
    private static var window = UIBackgroundTaskIdentifier.invalid

    /// Registers the daily task. iOS requires this before launch finishes.
    static func register() {
        _ = BGTaskScheduler.shared.register(forTaskWithIdentifier: taskIdentifier, using: .main) { launched in
            guard let launched = launched as? BGProcessingTask else {
                launched.setTaskCompleted(success: false)
                return
            }
            task?.setTaskCompleted(success: false)
            task = launched
            launched.expirationHandler = {
                DispatchQueue.main.async {
                    finishTask(success: false)
                    NotificationCenter.default.post(name: taskEvent, object: "expired")
                }
            }
            _ = schedule()
            NotificationCenter.default.post(name: taskEvent, object: "started")
        }
    }

    /// Asks for the next daily run on external power with a network. Replaces
    /// any earlier request with the same identifier.
    static func schedule() -> Bool {
        let request = BGProcessingTaskRequest(identifier: taskIdentifier)
        request.requiresNetworkConnectivity = true
        request.requiresExternalPower = true
        request.earliestBeginDate = Date(timeIntervalSinceNow: 12 * 60 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch {
            return false
        }
    }

    /// Whether a launched task is waiting for JavaScript, for a bridge that
    /// started listening after the task began.
    static var hasTask: Bool {
        task != nil
    }

    static func finishTask(success: Bool) {
        task?.setTaskCompleted(success: success)
        task = nil
    }

    /// Keeps the app running for a backup started as it leaves the screen.
    /// iOS ends the window when its time runs out; the run then stops at its
    /// next network step and reports a retryable code.
    static func beginWindow() -> Bool {
        guard window == .invalid else { return true }
        window = UIApplication.shared.beginBackgroundTask(withName: "OrotICloudBackup") { endWindow() }
        return window != .invalid
    }

    static func endWindow() {
        guard window != .invalid else { return }
        UIApplication.shared.endBackgroundTask(window)
        window = .invalid
    }

    /// The conditions automatic backups wait for. `wifi` excludes expensive
    /// paths such as a personal hotspot, which iOS reports as Wi-Fi.
    static func conditions() async -> [String: Any] {
        let path = await currentPath()
        let network = if path.status != .satisfied {
            "none"
        } else if path.isExpensive || path.usesInterfaceType(.cellular) {
            "cellular"
        } else {
            "wifi"
        }
        let unlocked = await MainActor.run { UIApplication.shared.isProtectedDataAvailable }
        return [
            "network": network,
            "constrained": path.isConstrained,
            "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "unlocked": unlocked,
        ]
    }

    private static func currentPath() async -> NWPath {
        await withCheckedContinuation { continuation in
            let monitor = NWPathMonitor()
            let once = Once()
            monitor.pathUpdateHandler = { path in
                guard once.claim() else { return }
                monitor.cancel()
                continuation.resume(returning: path)
            }
            monitor.start(queue: DispatchQueue(label: "com.orot.mobile.icloud-backup.path"))
        }
    }

    /// Lets only the first path update resume the continuation.
    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var claimed = false

        func claim() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            guard !claimed else { return false }
            claimed = true
            return true
        }
    }

    /// Posts one backup notice when the user already allows notifications;
    /// a backup never asks for permission. A newer notice replaces the last.
    static func postNotice(title: String, body: String) async -> String {
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional || status == .ephemeral else { return "notAuthorized" }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.userInfo = ["kind": noticeKind]
        center.removeDeliveredNotifications(withIdentifiers: [noticeIdentifier])
        do {
            try await center.add(UNNotificationRequest(identifier: noticeIdentifier, content: content, trigger: nil))
            return "posted"
        } catch {
            return "failed"
        }
    }

    static let noticeKind = "icloud_backup"
    private static let noticeIdentifier = "com.orot.mobile.icloud-backup.notice"
}

/// The backup status shown in Settings: times, the last result code and
/// counts only, never content. It lives beside the ledger, outside device
/// backups, and is readable after the first unlock for background runs.
enum ICloudBackupStatusFile {
    static let maxBytes = 16 * 1024

    static func url() throws -> URL {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { throw ICloudBackupFailure.failed }
        return support.appendingPathComponent("ICloudBackup/status.json")
    }

    static func read() -> String? {
        guard let data = try? Data(contentsOf: url()), data.count <= maxBytes else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ text: String) throws {
        let data = Data(text.utf8)
        guard data.count <= maxBytes else { throw ICloudBackupFailure.failed }
        var target = try url()
        try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: target, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        try target.setResourceValues(excluded)
    }
}
