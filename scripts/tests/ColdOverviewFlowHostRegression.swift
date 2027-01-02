import Foundation
import UIKit

extension ColdOverviewRecordHost {
    static func fileKeepsTheLatestTwenty(_ folder: URL) throws {
        let history = ColdOverviewHistory(applicationSupport: folder)
        for index in 1 ... 25 {
            var start = syntheticStart()
            start.recorderMs = Double(index)
            try history.save(start, replacing: false)
        }
        expect(history.read().starts.map(\.recorderMs) == (6 ... 25).map(Double.init), "The latest 20 starts are not kept")
        var known = syntheticStart()
        known.recorderMs = 99
        try history.save(known, replacing: true)
        expect(history.read().starts.map(\.recorderMs) == (6 ... 24).map(Double.init) + [99], "A start was written twice")

        // No device backup, no copy by Orot's own backup, and no place that iOS clears.
        let kept = try URL(fileURLWithPath: history.directory.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
        expect(kept.isExcludedFromBackup == true, "The folder is part of a device backup")
        let file = history.directory.appendingPathComponent("starts.json")
        for set in ICloudBackupFileSets.registered(applicationSupport: folder) {
            expect(set.directory.path != history.directory.path && !set.accepts("starts.json"), "\(set.id) copies the record")
        }
        // Damaged contents start a new list and never stop a start.
        try Data("{".utf8).write(to: file)
        try history.save(syntheticStart(), replacing: false)
        expect(history.read().starts.count == 1, "A damaged file was not replaced")
    }

    static func firstStartAfterAnInstallationOrRestart(_ folder: URL) throws {
        let history = ColdOverviewHistory(applicationSupport: folder)
        let start = syntheticStart()
        let long = Date(timeIntervalSinceNow: -86400), soon = Date(timeIntervalSinceNow: 86400)
        func flags(_ start: ColdOverviewStart, _ installed: Date?, _ restarted: Date?) -> [Bool] {
            let marked = history.marked(start, .init(installed: installed, restarted: restarted))
            return [marked.firstAfterInstall, marked.firstAfterRestart]
        }
        expect(flags(start, long, long) == [true, true], "Without an earlier record a start is the first")
        try history.save(start, replacing: false)
        expect(flags(start, long, long) == [false, false], "A later start is marked as the first")
        expect(flags(start, soon, long) == [true, false], "The same commit installed again is not noticed")
        expect(flags(start, long, soon) == [false, true], "A restart is not noticed")
        expect(flags(start, nil, nil) == [false, false], "An unknown time was taken for an installation")
        var other = start
        other.commit = String(repeating: "b2", count: 20)
        expect(flags(other, long, long) == [true, false], "Another build is not noticed")
    }

    static func launchFacts(_: URL) {
        let kind = ColdOverviewLaunch.kind
        expect(kind([:], 200, 240) == .cold, "An ordinary start is not cold")
        expect(kind(["ActivePrewarm": "1"], 200, 240) == .prewarmed, "A process that iOS prepared is not noticed")
        expect(kind([:], 200, 1200) == .background, "A process that ran without a window is not noticed")
        expect(ColdOverviewRecord(commit: "", launch: .background).start.inMemoryBefore, "It was in memory before")
        // This process began before its first line ran, and not long ago.
        let first = ColdOverviewLaunch.milliseconds()
        expect(first > 0 && first < 60000, "The process start is not measured: \(first)")
        expect(ColdOverviewLaunch.milliseconds() >= first, "The clock runs backwards")
        let origin = ColdOverviewLaunch.origin()
        expect(origin.restarted.map { $0 < Date() } == true && origin.installed != nil, "The system times are not read")
        expect(ColdOverviewLaunch.commit() == "unknown", "A build without the file must say so")
    }
}

/// The shipping owner of the record with real queues, from the first mark to the file.
enum ColdOverviewFlowHost {
    static func run(_ folder: URL) throws {
        var shown: (() -> Void)?
        var mounted: (() -> Void)?
        let trace = ColdOverviewTrace(applicationSupport: folder) { frame in
            shown = frame
            return nil
        }
        let history = ColdOverviewHistory(applicationSupport: folder)
        let window = UIView(), splash = UIView()
        splash.accessibilityIdentifier = ColdOverviewDrawing.splash
        window.addSubview(splash)
        trace.appLaunched()
        trace.sceneConnected(root: window) { mounted = $0; return NSObject() }
        expect(mounted == nil, "A covered startup enrolls a mount observer")

        var answered = false
        trace.afterFirstDisplay { answered = true }
        DispatchQueue.global().sync {
            trace.receive(mark("ordinary", "read", "completed", 1), at: 50)
            trace.receive(mark("entry", "reveal", "completed", 2), at: 51)
        }
        settle()
        expect(shown == nil, "The splash is still on the screen")
        splash.removeFromSuperview()
        mounted?()
        wait { shown != nil }
        expect(!answered, "The first display is its frame, not the update before it")
        shown?()
        expect(answered, "JavaScript is not asked at the first display")
        settle()
        expect(!FileManager.default.fileExists(atPath: history.directory.path), "The file is written before first usable")

        trace.receive(mark("entry", "answer", "ready", 3), at: 52)
        wait { history.read().starts.count == 1 }
        let usable = history.read().starts[0]
        expect(usable.momentsMs[.firstUsable] != nil && usable.end == nil, "First usable is not saved")
        expect(usable.firstAfterInstall && usable.reveal == .storedValues, "The first save misses a fact")
        trace.leftForeground()
        wait { history.read().starts.first?.end == .left }
        let ended = history.read().starts
        expect(ended.count == 1 && ended[0].firstAfterInstall, "The end of a start is not the same start")
        try ColdOverviewMountObservationHost.run(folder.appendingPathComponent("native"))
        nilWindowFallback()
    }

    private static func nilWindowFallback() {
        let trace = ColdOverviewTrace(applicationSupport: nil) { _ in nil }
        var root: UIView? = UIView()
        weak let releasedRoot = root
        var enrolled = false
        trace.sceneConnected(root: root!) { [weak root] _ in
            guard root != nil else { return nil }
            enrolled = true
            return NSObject()
        }
        var ended = 0
        trace.afterObservationEnds { ended += 1 }
        trace.leftForeground(root: nil)
        expect(ended == 0, "A missing unrelated window ends a live startup")
        root = nil
        expect(releasedRoot == nil, "The startup observer retains its root before reveal")
        trace.leftForeground(root: nil)
        trace.leftForeground(root: nil)
        expect(ended == 1, "The missing startup window is not retired exactly once")
        trace.receive(mark("entry", "reveal", "completed", 1), at: 50)
        settle()
        expect(!enrolled && ended == 1, "A late reveal reopens the released startup observer")
    }

    /// Lets the main queue finish what already waits in it.
    private static func settle() {
        var done = false
        DispatchQueue.main.async { done = true }
        wait { done }
    }

    private static func wait(_ condition: () -> Bool) {
        let limit = Date(timeIntervalSinceNow: 20)
        while !condition() {
            expect(Date() < limit, "The record did not arrive")
            RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.01))
        }
    }
}
