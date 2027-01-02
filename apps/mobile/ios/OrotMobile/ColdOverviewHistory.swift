import Foundation

/// The latest starts, in `Library/Application Support/ColdOverviewTrace/starts.json`.
/// iOS does not clear that folder by itself. The folder is excluded from device backups,
/// Orot's own backup copies only its named folders, and nothing sends the file anywhere.
/// It leaves with the app. Reading or writing it never runs on the main thread.
struct ColdOverviewHistory {
    static let folder = LocalDataFolders.Folder.coldOverviewTrace.name
    static let file = LocalDataFolders.KeptFile.coldStarts.name
    static let limit = 20

    struct Contents: Codable, Equatable {
        var format = 1
        var starts: [ColdOverviewStart] = []
    }

    /// What the file system says about the last start. These times are compared only.
    struct Origin {
        var installed: Date?
        var restarted: Date?
    }

    let directory: URL
    private var url: URL {
        directory.appendingPathComponent(Self.file)
    }

    init(applicationSupport: URL) {
        directory = LocalDataFolders.Folder.coldOverviewTrace.location(under: applicationSupport)
    }

    func read() -> Contents {
        guard let data = try? Data(contentsOf: url),
              let contents = try? JSONDecoder().decode(Contents.self, from: data) else { return Contents() }
        return contents
    }

    /// The first start after an installation or a restart is the one whose previous record was
    /// written before it. Without a previous record nothing older is known, so both are true.
    func marked(_ start: ColdOverviewStart, _ origin: Origin) -> ColdOverviewStart {
        var start = start
        let written = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
        guard let written, let previous = read().starts.last else {
            start.firstAfterInstall = true
            start.firstAfterRestart = true
            return start
        }
        start.firstAfterInstall = previous.commit != start.commit || origin.installed.map { $0 > written } ?? false
        start.firstAfterRestart = origin.restarted.map { $0 > written } ?? false
        return start
    }

    /// `replacing` is true when this process already wrote its start and now knows more.
    func save(_ start: ColdOverviewStart, replacing: Bool) throws {
        var contents = read()
        if replacing, !contents.starts.isEmpty {
            contents.starts.removeLast()
        }
        contents.starts = (contents.starts + [start]).suffix(Self.limit)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        // Replacing the file would drop its own flag, so the folder carries it.
        var excluded = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try excluded.setResourceValues(values)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        // Timings are not protected content, and a start can end behind the lock screen.
        try encoder.encode(contents).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
