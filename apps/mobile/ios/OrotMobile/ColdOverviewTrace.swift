import UIKit

/// One trace mark from JavaScript. The names are closed, and anything else is dropped.
struct ColdOverviewReceipt: Codable {
    let lane: String
    let stage: String
    let outcome: String
    let attempt: Int
    let elapsedMs: Double

    static func accepted(lane: String, payload: String) -> ColdOverviewReceipt? {
        guard payload.utf8.count <= 200,
              let body = try? JSONDecoder().decode(ColdOverviewReceipt.self, from: Data(payload.utf8)),
              body.lane == lane, lanes.contains(lane), stages.contains(body.stage),
              outcomes.contains(body.outcome), (0 ... 4096).contains(body.attempt),
              (0 ... 300_000).contains(body.elapsedMs) else { return nil }
        return body
    }

    static let lanes: Set<String> = [
        "entry", "database", "ordinary", "recentChanges", "deferredSteps", "visitQuestions",
        "nextVisit", "workoutHeart", "savedReports", "possibility",
    ]
    static let stages: Set<String> = [
        "owner", "foreground", "key", "protection", "writer", "admission",
        "read", "projection", "publication", "commit", "reveal", "answer",
        "dailyTotals", "sleep", "sources", "heartRate", "bloodPressure", "clocks", "steps", "workoutAnswer",
        "besideCharts", "wait", "run", "blocked",
    ]
    static let outcomes: Set<String> = [
        "started", "completed", "failed", "discarded", "unavailable",
        "ready", "verified-empty", "bypassed", "expired",
    ]
}

/// Keeps the record of this process's start, in every build and without a switch.
/// Marks wait behind a lock; the record itself is used on the main thread, and files on a
/// background queue. Nothing here is written before the first touch could be answered.
final class ColdOverviewTrace {
    static let shared = ColdOverviewTrace()

    private let lock = NSLock()
    private var inbox: [(receipt: ColdOverviewReceipt, ms: Double)] = []
    private var displayWaiters: [() -> Void] = []
    private var isDisplayed = false

    private var appLaunchedMs = 0.0
    private var record: ColdOverviewRecord?
    private var display: ColdOverviewDisplay?
    private weak var sceneRoot: UIView?
    private var mounts: AnyObject?
    private var lateRead: ColdOverviewLateMountObservation?
    private var observe: ((@escaping () -> Void) -> AnyObject?)?
    private let observationLifetime = ColdOverviewObservationLifetime()
    private var link: AnyObject?

    /// Tests give their own folder and frames.
    private let applicationSupport: URL?
    private let nextFrame: (@escaping () -> Void) -> AnyObject?

    private let files = DispatchQueue(label: "com.orot.mobile.cold-overview", qos: .utility)
    /// Used on `files` only: what the first save found out about this start.
    private var saved: ColdOverviewStart?

    init(
        applicationSupport: URL? = LocalDataFolders.root(.support),
        nextFrame: @escaping (@escaping () -> Void) -> AnyObject? = { ColdOverviewFrame($0) },
    ) {
        self.applicationSupport = applicationSupport
        self.nextFrame = nextFrame
    }

    static func handle(_ feature: String, lane: String, payload: String) -> Bool {
        guard feature == "cold_overview" else { return false }
        if let receipt = ColdOverviewReceipt.accepted(lane: lane, payload: payload) {
            shared.receive(receipt, at: ColdOverviewLaunch.milliseconds())
        }
        return true
    }

    func appLaunched() {
        appLaunchedMs = ColdOverviewLaunch.milliseconds()
    }

    /// The window-scoped marker signals native mounts; the actual read waits until
    /// peer callbacks have finished at the end of this main-loop turn.
    func sceneConnected(root: UIView, observe: @escaping (@escaping () -> Void) -> AnyObject?) {
        // A second window of the same process is not a start.
        guard record == nil else { return }
        let now = ColdOverviewLaunch.milliseconds()
        let launch = ColdOverviewLaunch.kind(
            environment: ProcessInfo.processInfo.environment, appLaunchedMs: appLaunchedMs, sceneConnectedMs: now,
        )
        var record = ColdOverviewRecord(commit: ColdOverviewLaunch.commit(), launch: launch)
        record.reach(.appLaunched, at: appLaunchedMs)
        record.reach(.sceneConnected, at: now)
        self.record = record
        let clock = ColdOverviewDisplay.Clock(
            now: { ColdOverviewLaunch.milliseconds() },
            nextFrame: { [weak self] shown in self?.link = self?.nextFrame(shown) },
            after: { seconds, work in DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work) },
        )
        let display = ColdOverviewDisplay(
            root: root, clock: clock,
            update: { [weak self] change in
                guard var record = self?.record else { return }
                change(&record)
                self?.record = record
            },
            displayed: { [weak self] in self?.releaseDisplayWaiters() },
            ended: { [weak self] in
                self?.mounts = nil
                self?.lateRead = nil
                self?.observe = nil
                self?.observationLifetime.end()
                self?.save()
            },
        )
        self.display = display
        sceneRoot = root
        self.observe = observe
    }

    private func beginObservation() {
        guard let observe else { return }
        self.observe = nil
        guard let late = ColdOverviewLateMountObservation({ [weak display = display] in display?.mounted() }),
              let token = observe({ [weak late] in late?.mark() })
        else {
            observationLifetime.end()
            return
        }
        lateRead = late
        mounts = token
    }

    func afterObservationEnds(_ work: @escaping () -> Void) {
        observationLifetime.wait(work)
    }

    /// Only the startup window owns the current observation. A nil disconnect
    /// ends it only if the original weak root is also gone.
    func leftForeground(root: UIView?) {
        guard sceneRoot === root else { return }
        leftForeground()
    }

    func leftForeground() {
        display?.end(.left)
    }

    /// Calls back once the first frame of At a Glance is on the screen.
    func afterFirstDisplay(_ work: @escaping () -> Void) {
        lock.lock()
        let now = isDisplayed
        if !now {
            displayWaiters.append(work)
        }
        lock.unlock()
        if now {
            work()
        }
    }

    private func releaseDisplayWaiters() {
        lock.lock()
        isDisplayed = true
        let waiters = displayWaiters
        displayWaiters = []
        lock.unlock()
        waiters.forEach { $0() }
    }

    func receive(_ receipt: ColdOverviewReceipt, at ms: Double) {
        if receipt.stage == "answer" {
            // A touch needs both threads, so the main thread takes the time of the answer.
            DispatchQueue.main.async { [self] in
                record?.answered(at: ColdOverviewLaunch.milliseconds())
                save()
            }
            return
        }
        lock.lock()
        inbox.append((receipt, ms))
        lock.unlock()
        guard receipt.stage == "reveal" else { return }
        DispatchQueue.main.async { [self] in
            switch receipt.outcome {
            case "completed": record?.reveal(.storedValues)
            case "expired": record?.reveal(.ceiling)
            case "bypassed":
                // A link or a notification opened another screen; At a Glance is not shown.
                record?.reveal(.otherScreen)
                display?.end(.left)
                return
            default: return
            }
            beginObservation()
            display?.reveal()
        }
    }

    private func save() {
        lock.lock()
        let marks = inbox
        inbox = []
        lock.unlock()
        for mark in marks {
            record?.receive(mark.receipt, at: mark.ms)
        }
        guard let start = record?.snapshot() else { return }
        files.async { [self] in
            guard let applicationSupport else { return }
            let history = ColdOverviewHistory(applicationSupport: applicationSupport)
            var next = start
            if let saved {
                next.firstAfterInstall = saved.firstAfterInstall
                next.firstAfterRestart = saved.firstAfterRestart
            } else {
                next = history.marked(start, ColdOverviewLaunch.origin())
            }
            // A full disk loses this record and nothing else.
            guard (try? history.save(next, replacing: saved != nil)) != nil else { return }
            saved = next
        }
    }
}

/// One callback at the next refresh of the display.
private final class ColdOverviewFrame: NSObject {
    private let shown: () -> Void

    init(_ shown: @escaping () -> Void) {
        self.shown = shown
        super.init()
        CADisplayLink(target: self, selector: #selector(fire)).add(to: .main, forMode: .common)
    }

    @objc private func fire(_ link: CADisplayLink) {
        link.invalidate()
        shown()
    }
}
