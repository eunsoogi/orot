import Foundation

/// Which snapshots to keep after a new snapshot commits.
///
/// Per device, the rule keeps the newest three snapshots, the newest snapshot
/// of each of the last seven calendar days, and the newest snapshot of each of
/// the last four weeks (seven-day windows ending now). That is at most about
/// ten snapshots. A device never removes another device's snapshots, and the
/// newest snapshot of this device is always kept.
enum ICloudBackupRetention {
    static let recentCount = 3
    static let dailyDays = 7
    static let weeklyWeeks = 4

    /// Returns the snapshot IDs of `deviceInstallID` that may be deleted.
    static func expired(
        _ snapshots: [ICloudBackupSnapshot],
        deviceInstallID: String,
        now: Date,
        calendar: Calendar = .current,
    ) -> Set<String> {
        let own = snapshots
            .filter { $0.deviceInstallID == deviceInstallID }
            .sorted { ($0.createdAt, $0.snapshotID) > ($1.createdAt, $1.snapshotID) }
        var keep = Set(own.prefix(recentCount).map(\.snapshotID))
        let today = calendar.startOfDay(for: now)
        for offset in 0 ..< dailyDays {
            guard let start = calendar.date(byAdding: .day, value: -offset, to: today),
                  let end = calendar.date(byAdding: .day, value: 1, to: start) else { continue }
            if let newest = own.first(where: { $0.createdAt >= start && $0.createdAt < end }) {
                keep.insert(newest.snapshotID)
            }
        }
        for week in 0 ..< weeklyWeeks {
            let end = now.addingTimeInterval(-Double(week) * 7 * 86400)
            let start = end.addingTimeInterval(-7 * 86400)
            if let newest = own.first(where: { $0.createdAt > start && $0.createdAt <= end }) {
                keep.insert(newest.snapshotID)
            }
        }
        return Set(own.map(\.snapshotID)).subtracting(keep)
    }

    /// File blobs referenced by no remaining snapshot, created before `cutoff`.
    /// The cutoff spares blobs that another device is still uploading for a
    /// snapshot it has not committed yet.
    static func unreferenced(
        _ blobs: [(blob: ICloudBackupBlob, created: Date)],
        referenced: Set<String>,
        cutoff: Date,
    ) -> [ICloudBackupBlob] {
        blobs.filter { !referenced.contains($0.blob.blobID) && $0.created < cutoff }.map(\.blob)
    }
}
