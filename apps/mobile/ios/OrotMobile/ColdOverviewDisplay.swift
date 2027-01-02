import CoreFoundation
import UIKit

/// Follows the screen from the end of the splash until nothing more belongs to the start.
/// It only reads views, on the main thread: it adds no cover, wait or layout pass.
final class ColdOverviewDisplay {
    /// The splash itself never lasts longer, and a read that is still open by then has given up.
    static let watchSeconds: TimeInterval = 10

    struct Clock {
        var now: () -> Double
        /// Runs once when the frame that is being prepared is on the screen.
        var nextFrame: (@escaping () -> Void) -> Void
        var after: (TimeInterval, @escaping () -> Void) -> Void
    }

    private enum Phase { case covered, revealed, presenting, watching, ended }

    private var phase = Phase.covered
    private weak var root: UIView?
    private weak var screen: UIView?
    private var drawn: [ColdOverviewWidget: ColdOverviewDrawing] = [:]
    private var touch: ColdOverviewTouch?
    private let clock: Clock
    private let update: ((inout ColdOverviewRecord) -> Void) -> Void
    private let displayed: () -> Void
    private let ended: () -> Void

    init(
        root: UIView, clock: Clock, update: @escaping ((inout ColdOverviewRecord) -> Void) -> Void,
        displayed: @escaping () -> Void, ended: @escaping () -> Void,
    ) {
        self.root = root
        self.clock = clock
        self.update = update
        self.displayed = displayed
        self.ended = ended
    }

    /// React removed the splash. Its views follow a moment later.
    func reveal() {
        guard phase == .covered else { return }
        phase = .revealed
        mounted()
    }

    /// A native update finished in this turn. Do not read widgets under the splash.
    func mounted() {
        guard let root else { return end(.left) }
        switch phase {
        case .revealed:
            guard ColdOverviewDrawing.find(ColdOverviewDrawing.splash, in: root, skipping: ColdOverviewDrawing.coveredScene) == nil
            else { return }
            phase = .presenting
            clock.nextFrame { [weak self] in self?.present() }
        case .watching: compare()
        case .covered, .presenting, .ended: return
        }
    }

    func end(_ reason: ColdOverviewStart.End) {
        guard phase != .ended else { return }
        // A change without a React update, such as a loaded image, is found here at the latest.
        if phase == .watching, reason == .watched {
            compare()
        }
        guard phase != .ended else { return }
        phase = .ended
        if let touch {
            touch.view?.removeGestureRecognizer(touch)
        }
        touch = nil
        drawn = [:]
        let now = clock.now()
        update { $0.finish(reason, at: now) }
        ended()
    }

    private func present() {
        guard phase == .presenting else { return }
        guard let root else { return end(.left) }
        phase = .watching
        let now = clock.now()
        update { $0.reach(.firstDisplay, at: now) }
        // Ask JavaScript first, so that the first reading below cannot hold back its answer.
        displayed()
        let touch = ColdOverviewTouch { [weak self] in self?.end(.touched) }
        root.addGestureRecognizer(touch)
        self.touch = touch
        screen = ColdOverviewDrawing.find(ColdOverviewDrawing.screen, in: root)
        drawn = screen.map(ColdOverviewDrawing.read) ?? [:]
        let spent = clock.now() - now
        update {
            $0.show(self.drawn.keys)
            $0.spend(spent)
        }
        clock.after(Self.watchSeconds) { [weak self] in self?.end(.watched) }
    }

    private func compare() {
        guard let root, let screen, screen.isDescendant(of: root) else { return end(.left) }
        let now = clock.now()
        let next = ColdOverviewDrawing.read(screen)
        update {
            for widget in ColdOverviewWidget.allCases {
                $0.change(widget, ColdOverviewDrawing.changes(from: self.drawn[widget], to: next[widget]), at: now)
            }
            $0.show(next.keys)
        }
        drawn = next
        let spent = clock.now() - now
        update { $0.spend(spent) }
    }
}

/// Notices that a finger is down and fails at once, so every other gesture works as before.
final class ColdOverviewTouch: UIGestureRecognizer {
    private let touched: () -> Void

    init(touched: @escaping () -> Void) {
        self.touched = touched
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_: Set<UITouch>, with _: UIEvent) {
        state = .failed
        touched()
    }

    override func canPrevent(_: UIGestureRecognizer) -> Bool {
        false
    }
}

/// A Fabric mount only marks pending work. Before waiting, after earlier peer
/// observers (including React Native's order-zero callbacks), sample once. An
/// idle turn with no mount performs no native view read and starts no timer.
/// Mutations coalesced in one turn cannot expose intermediate drawn frames.
final class ColdOverviewLateMountObservation {
    private var observer: CFRunLoopObserver?
    private var pending = false
    private let updated: () -> Void

    init?(_ updated: @escaping () -> Void) {
        self.updated = updated
        guard let observer = CFRunLoopObserverCreateWithHandler(
            nil, CFRunLoopActivity.beforeWaiting.rawValue, true, CFIndex.max,
            { [weak self] _, _ in self?.sample() },
        ) else { return nil }
        self.observer = observer
        CFRunLoopAddObserver(CFRunLoopGetMain(), observer, CFRunLoopMode.commonModes)
    }

    func mark() {
        pending = true
    }

    private func sample() {
        guard pending else { return }
        pending = false
        updated()
    }

    deinit {
        if let observer {
            CFRunLoopObserverInvalidate(observer)
        }
    }
}

/// Native owns the end of the bounded watch; JavaScript tears down the marker
/// without using a second timeout or changing the first-display promise.
final class ColdOverviewObservationLifetime {
    private let lock = NSLock()
    private var ended = false
    private var waiters: [() -> Void] = []

    func wait(_ work: @escaping () -> Void) {
        lock.lock()
        let finished = ended
        if !finished {
            waiters.append(work)
        }
        lock.unlock()
        if finished {
            work()
        }
    }

    func end() {
        lock.lock()
        ended = true
        let saved = waiters
        waiters = []
        lock.unlock()
        saved.forEach { $0() }
    }
}
