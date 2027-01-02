import CoreFoundation
import Foundation
import UIKit

/// Actual CoreFoundation scheduling and UIKit geometry with synthetic mount
/// signals. The app-owned Fabric marker supplies those signals in an app build.
enum ColdOverviewMountObservationHost {
    static func run(_ folder: URL) throws {
        noOpIdleAndCoalescedMounts()
        try nativeGeometry(folder.appendingPathComponent("geometry"))
        lifecycleEnd()
        try missingRoot(folder.appendingPathComponent("missing-root"))
        try missingRootBeforeFrame(folder.appendingPathComponent("missing-before-frame"))
    }

    private static func noOpIdleAndCoalescedMounts() {
        var reads = 0
        var owner = ColdOverviewLateMountObservation { reads += 1 }
        expect(owner != nil, "The late observer cannot be registered")
        var idle = false
        let idleWitness = earlier { idle = true }
        wait { idle }
        CFRunLoopObserverInvalidate(idleWitness)
        expect(reads == 0, "An idle turn reads the widget tree")

        var marked = false
        let sameTurn = earlier {
            owner?.mark()
            owner?.mark()
            marked = true
        }
        wait { marked && reads > 0 }
        CFRunLoopObserverInvalidate(sameTurn)
        expect(reads == 1, "Two mounts before the same frame are read twice")
        var nextFrame = false
        let separate = earlier {
            owner?.mark()
            nextFrame = true
        }
        wait { nextFrame && reads == 2 }
        CFRunLoopObserverInvalidate(separate)
        owner?.mark()
        owner = nil
        var released = false
        let witness = earlier { released = true }
        wait { released }
        CFRunLoopObserverInvalidate(witness)
        expect(reads == 2, "A released marker still reads pending geometry")
    }

    private static func nativeGeometry(_ folder: URL) throws {
        var frame: (() -> Void)?
        var marker: (() -> Void)?
        var idleTurns = 0
        var scheduledOnTurn: Int?
        let trace = ColdOverviewTrace(applicationSupport: folder) { shown in
            frame = shown
            scheduledOnTurn = idleTurns
            return nil
        }
        let history = ColdOverviewHistory(applicationSupport: folder)
        let root = UIView(), splash = UIView(), screen = UIView(), widget = UIView(), text = UILabel()
        splash.accessibilityIdentifier = ColdOverviewDrawing.splash
        screen.accessibilityIdentifier = ColdOverviewDrawing.screen
        widget.accessibilityIdentifier = "overview-metric-tile-steps"
        text.text = "synthetic one"
        widget.addSubview(text)
        screen.addSubview(widget)
        root.addSubview(screen)
        root.addSubview(splash)
        trace.appLaunched()
        trace.sceneConnected(root: root) { marker = $0; return NSObject() }
        var answered = false
        var endCount = 0
        trace.afterFirstDisplay { answered = true }
        trace.afterObservationEnds { endCount += 1 }
        trace.receive(mark("entry", "reveal", "completed", 1), at: 50)
        wait { marker != nil }
        expect(frame == nil && !answered, "A covered screen is displayed")
        let removal = earlier(repeats: true) {
            idleTurns += 1
            if idleTurns == 1 {
                splash.removeFromSuperview()
                marker?()
            }
        }
        wait { frame != nil }
        expect(scheduledOnTurn == 1 && !answered, "Reveal is delayed to a later turn or skips the first frame")
        CFRunLoopObserverInvalidate(removal)
        frame?()
        expect(answered, "The first frame does not release the touch response")
        expect(!FileManager.default.fileExists(atPath: history.directory.path), "The file is written before first usable")

        // An intermediate change restored in the same native turn is not a displayed frame.
        var transient = false
        let noDrawnChange = earlier {
            text.text = "synthetic transient"
            marker?()
            text.text = "synthetic one"
            marker?()
            transient = true
        }
        wait { transient }
        CFRunLoopObserverInvalidate(noDrawnChange)
        trace.receive(mark("entry", "answer", "ready", 2), at: 51)
        wait { history.read().starts.count == 1 }
        let initial = history.read().starts[0]
        expect(initial.changes.isEmpty && initial.widgets == [.steps], "A transient non-frame change is reported")

        func change(_ value: String, after previous: Double? = nil) -> ColdOverviewStart {
            var committed = false
            let update = earlier {
                text.text = value
                marker?()
                committed = true
            }
            wait { committed }
            CFRunLoopObserverInvalidate(update)
            trace.receive(mark("entry", "answer", "ready", 3), at: 52)
            wait {
                guard let changed = history.read().starts.first?.changes.first else { return false }
                return previous.map { changed.lastMs > $0 } ?? true
            }
            return history.read().starts[0]
        }
        let second = change("synthetic two")
        let third = change("synthetic three", after: second.changes[0].lastMs)
        expect(third.changes.map(\.kind) == [.value] && third.changes[0].widget == .steps, "A drawn change loses its kind or widget")
        expect(third.changes[0].firstMs == second.changes[0].firstMs &&
            third.changes[0].lastMs > second.changes[0].lastMs, "Separate visible turns lose the first or last time")
        expect(third.momentsMs[.firstDisplay] == initial.momentsMs[.firstDisplay] &&
            third.momentsMs[.firstUsable] == initial.momentsMs[.firstUsable], "The watch changes first-display or first-usable timing")

        var idle = false
        let witness = earlier { idle = true }
        wait { idle }
        CFRunLoopObserverInvalidate(witness)
        trace.leftForeground(root: UIView())
        expect(endCount == 0, "Another window retires the first window's observer")
        trace.leftForeground(root: root)
        trace.leftForeground(root: root)
        wait { history.read().starts.first?.end == .left }
        let ended = history.read().starts[0]
        expect(endCount == 1 && ended.recorderMs == third.recorderMs, "A no-op idle turn reads the tree or end resolves twice")
        expect(ended.momentsMs[.settled] == third.changes[0].lastMs, "The last visible change is not the settled time")
        trace.afterObservationEnds { endCount += 1 }
        expect(endCount == 2, "A late teardown subscriber is left waiting")
    }

    private static func lifecycleEnd() {
        let unavailable = ColdOverviewTrace(applicationSupport: nil) { _ in nil }
        let root = UIView()
        unavailable.appLaunched()
        unavailable.sceneConnected(root: root) { _ in nil }
        var unavailableCount = 0
        unavailable.afterObservationEnds { unavailableCount += 1 }
        unavailable.receive(mark("entry", "reveal", "completed", 1), at: 50)
        wait { unavailableCount == 1 }
        unavailable.leftForeground()
        expect(unavailableCount == 1, "An unavailable marker resolves again on leave")

        let bypassed = ColdOverviewTrace(applicationSupport: nil) { _ in
            expect(false, "A bypassed entry schedules a display frame")
            return nil
        }
        var enrolled = false
        var bypassedCount = 0
        bypassed.sceneConnected(root: root) { _ in enrolled = true; return NSObject() }
        bypassed.afterObservationEnds { bypassedCount += 1 }
        bypassed.receive(mark("entry", "reveal", "bypassed", 1), at: 50)
        wait { bypassedCount == 1 }
        bypassed.receive(mark("entry", "reveal", "completed", 2), at: 51)
        var laterTurn = false
        DispatchQueue.main.async { laterTurn = true }
        wait { laterTurn }
        expect(!enrolled && bypassedCount == 1, "A late reveal reopens a bypassed observer")
    }

    private static func missingRoot(_ folder: URL) throws {
        var marker: (() -> Void)?
        let trace = ColdOverviewTrace(applicationSupport: folder) { _ in
            expect(false, "A released root schedules a first display")
            return nil
        }
        let history = ColdOverviewHistory(applicationSupport: folder)
        var root: UIView? = UIView()
        let splash = UIView()
        splash.accessibilityIdentifier = ColdOverviewDrawing.splash
        root!.addSubview(splash)
        trace.sceneConnected(root: root!) { marker = $0; return NSObject() }
        var ended = 0
        trace.afterObservationEnds { ended += 1 }
        trace.receive(mark("entry", "reveal", "completed", 1), at: 50)
        wait { marker != nil }
        root = nil
        // A marker's native window-detach callback also marks a pending read.
        marker?()
        wait { history.read().starts.first?.end == .left }
        expect(ended == 1 && history.read().starts[0].momentsMs[.firstDisplay] == nil, "The missing root is not retired")
    }

    private static func missingRootBeforeFrame(_ folder: URL) throws {
        var frame: (() -> Void)?
        let trace = ColdOverviewTrace(applicationSupport: folder) { shown in
            frame = shown
            return nil
        }
        let history = ColdOverviewHistory(applicationSupport: folder)
        var root: UIView? = UIView()
        weak let gone = root
        trace.sceneConnected(root: root!) { _ in NSObject() }
        var ended = 0
        trace.afterObservationEnds { ended += 1 }
        trace.receive(mark("entry", "reveal", "completed", 1), at: 50)
        wait { frame != nil }
        root = nil
        expect(gone == nil, "The recorder retains a released native window")
        frame?()
        wait { history.read().starts.first?.end == .left }
        expect(ended == 1 && history.read().starts[0].momentsMs[.firstDisplay] == nil,
               "Losing the window between scheduling and frame delivery leaves the marker active")
    }

    /// Represents a native component callback earlier in the same run-loop activity.
    private static func earlier(repeats: Bool = false, _ work: @escaping () -> Void) -> CFRunLoopObserver {
        let observer = CFRunLoopObserverCreateWithHandler(
            nil, CFRunLoopActivity.beforeWaiting.rawValue, repeats, 0,
            { _, _ in work() },
        )!
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, CFRunLoopMode.commonModes)
        return observer
    }

    private static func wait(_ predicate: () -> Bool) {
        let limit = Date(timeIntervalSinceNow: 20)
        while !predicate() {
            expect(Date() < limit, "The native observation did not arrive")
            RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.01))
        }
    }
}
