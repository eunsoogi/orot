import Foundation

/// Shared skip guard for standalone host regressions that need protected files.
/// Some hosts (CI runners among them) cannot create or read a file with complete
/// protection; cases that depend on it are skipped there with a fixed reason, and
/// every other case still runs. Reasons are fixed labels: resource errors and
/// filesystem paths can be private.
enum HostProtectedFiles {
    static let skipReason = "host lacks protected files"

    /// Whether this host can write, protect and read back a file in the temporary directory.
    static func supported() -> Bool {
        let manager = FileManager.default
        let directory = manager.temporaryDirectory
            .appendingPathComponent("host-protected-files-\(UUID().uuidString)", isDirectory: true)
        defer { try? manager.removeItem(at: directory) }
        let probe = directory.appendingPathComponent("probe.txt")
        let bytes = Data("synthetic protected file probe".utf8)
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            try bytes.write(to: probe, options: [.atomic, .completeFileProtection])
            try manager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: probe.path)
            return try Data(contentsOf: probe) == bytes
        } catch {
            return false
        }
    }
}

/// Runs named host regression cases in order. A case that needs protected files is
/// skipped with a clear message on hosts without them; any failing case fails the run.
struct HostRegressionCases {
    private var failures = 0
    private var skipped = 0
    private var passed = 0
    private let protectedFiles = HostProtectedFiles.supported()

    mutating func run(_ name: String, needsProtectedFiles: Bool = false, _ body: () throws -> Void) {
        if needsProtectedFiles, !protectedFiles {
            skipped += 1
            print("SKIP: \(name): \(HostProtectedFiles.skipReason)")
            return
        }
        do {
            try body()
            passed += 1
            print("PASS: \(name)")
        } catch {
            failures += 1
            FileHandle.standardError.write(Data("FAIL: \(name): \(error)\n".utf8))
        }
    }

    /// Prints the summary and exits non-zero when any case failed.
    func finish() -> Never {
        print("Executed \(passed + failures + skipped) cases: \(passed) passed, \(skipped) skipped, \(failures) failed")
        exit(failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE)
    }
}
