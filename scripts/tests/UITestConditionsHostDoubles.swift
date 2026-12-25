import Foundation

/// Replaces only XCTest's external observation and scheduling boundary while compiling the actual helper.
/// Virtual time makes delayed reads deterministic; these doubles do not reproduce Apple's accessibility service.
@MainActor
enum UIObservationHost {
    static var time: TimeInterval = 0
    static var failures: [String] = []
    static var expectationObjects = 0
    static var evidence = 0
    static var endedCases = 0
    static var waitLines: [String] = []
    /// XCTest ends the case inside XCTFail, so only what was written before the failure reaches a hosted log.
    static var waitLinesAtFailure: [String] = []

    static func reset() {
        time = 0
        evidence = 0
        endedCases = 0
        waitLines = []
        waitLinesAtFailure = []
        failures = []
        expectationObjects = 0
    }
}

/// The helper's monotonic clock resolves to this module-local type only in the host regression executable.
@MainActor
struct ProcessInfo {
    static let processInfo = ProcessInfo()
    var systemUptime: TimeInterval {
        UIObservationHost.time
    }
}

/// Durations of the shipped waits follow the virtual clock too, so a limit of minutes needs no real time.
@MainActor
enum ContinuousClock {
    @MainActor
    struct Instant {
        let time: TimeInterval
        static var now: Instant {
            Instant(time: UIObservationHost.time)
        }

        func duration(to end: Instant) -> Duration {
            .seconds(end.time - time)
        }
    }

    static var now: Instant {
        .now
    }
}

/// Counts the evidence of a wait that reached its limit; the real one needs a device screen.
@MainActor
enum UITestWaitEvidence {
    static func keep() {
        UIObservationHost.evidence += 1
    }

    static func endCaseOnFailure() {
        UIObservationHost.endedCases += 1
    }
}

struct UIObservationFrame {
    let at: TimeInterval
    let label: String
    var value: String?
    var present = true
    var unavailable = false
}

struct XCUIElementSnapshot {
    let label: String
    let value: Any?
}

@MainActor
class XCUIElement {
    enum ElementType { case any }
    let frames: [UIObservationFrame]
    let readCost: TimeInterval
    var reads: [String: Int] = [:]

    init(_ frames: [UIObservationFrame], readCost: TimeInterval = 0.25) {
        self.frames = frames
        self.readCost = readCost
    }

    private var frame: UIObservationFrame {
        frames.last(where: { $0.at <= UIObservationHost.time }) ??
            UIObservationFrame(at: 0, label: "", present: false)
    }

    private func read(_ name: String) -> UIObservationFrame {
        reads[name, default: 0] += 1
        UIObservationHost.time += readCost
        return frame
    }

    var exists: Bool {
        let observed = read("exists")
        return observed.present && !observed.unavailable
    }

    var label: String {
        read("label").label
    }

    var value: Any? {
        read("value").value
    }

    var isHittable: Bool {
        true
    }

    /// XCTest names an element without a read.
    var description: String {
        "\"awaited-element\" Any"
    }

    var debugDescription: String {
        _ = read("description")
        return "host element"
    }

    func snapshot() throws -> XCUIElementSnapshot {
        let observed = read("snapshot")
        guard observed.present, !observed.unavailable else {
            throw NSError(domain: "ControlledObservation", code: 1)
        }
        return XCUIElementSnapshot(label: observed.label, value: observed.value)
    }

    /// Model the public wait contract, including a read that returns after its deadline.
    func waitForExistence(timeout: TimeInterval) -> Bool {
        reads["waitForExistence", default: 0] += 1
        let deadline = UIObservationHost.time + timeout
        while UIObservationHost.time <= deadline {
            let observed = read("waitObservation")
            if UIObservationHost.time <= deadline, observed.present {
                return true
            }
            UIObservationHost.time += 1
        }
        return false
    }
}

@MainActor
final class XCUIElementQuery {
    let firstMatch = XCUIElement([])
    func matching(identifier _: String) -> XCUIElementQuery {
        self
    }
}

@MainActor
final class XCUIApplication: XCUIElement {
    func descendants(matching _: ElementType) -> XCUIElementQuery {
        XCUIElementQuery()
    }

    func swipeUp() {}
}

@MainActor
final class XCTNSPredicateExpectation {
    let predicate: NSPredicate
    let object: Any?
    var isInverted = false
    var handler: (() -> Bool)?

    init(predicate: NSPredicate, object: Any?) {
        self.predicate = predicate
        self.object = object
        if object != nil {
            UIObservationHost.expectationObjects += 1
        }
    }
}

@MainActor
enum XCTWaiter {
    enum Result: Equatable { case completed, timedOut, interrupted }

    static func wait(for conditions: [XCTNSPredicateExpectation], timeout: TimeInterval) -> Result {
        let deadline = UIObservationHost.time + timeout
        while UIObservationHost.time <= deadline {
            // Like a synchronous predicate, evaluation may return after the waiter's nominal budget.
            // The helper must reject late matching observations itself instead of relying on cancellation.
            if conditions.allSatisfy({ $0.predicate.evaluate(with: $0.object) }) {
                return .completed
            }
            UIObservationHost.time += 1
        }
        return .timedOut
    }
}

@MainActor
func XCTAssertEqual<T: Equatable>(_ actual: T, _ expected: T, _ message: @autoclosure () -> String = "") {
    if actual != expected {
        UIObservationHost.failures.append(message())
    }
}

@MainActor
func XCTAssertTrue(
    _ actual: Bool, _ message: @autoclosure () -> String = "", file _: StaticString = #filePath, line _: UInt = #line,
) {
    if !actual {
        UIObservationHost.failures.append(message())
    }
}

@MainActor
func XCTFail(_ message: String, file _: StaticString = #filePath, line _: UInt = #line) {
    UIObservationHost.waitLinesAtFailure = UIObservationHost.waitLines
    UIObservationHost.failures.append(message)
}

/// Advances only the host regression clock; this is scheduling, never a successful condition.
@MainActor
enum RunLoop {
    static let current = Loop()
    @MainActor
    struct Loop {
        func run(until _: Date) {
            UIObservationHost.time += 1
            // No wait may run for an hour. Without this end, a wait without a limit would hang this regression.
            guard UIObservationHost.time < 3600 else {
                FileHandle.standardError.write(Data("a wait did not end within one virtual hour\n".utf8))
                exit(1)
            }
        }
    }
}

/// Keeps the lines that the shipped waits write.
@MainActor
func print(_ line: String) {
    UIObservationHost.waitLines.append(line)
}
