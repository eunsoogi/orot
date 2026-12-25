import XCTest

/// The waits of every UI test. Each one ends: with its condition, with the caller's own end, or at the limit.
/// The host regression compiles this whole file with doubles for XCTest.
@MainActor
extension UITestConditions {
    /// A case sets this to end its own waits sooner or later than the default; nil keeps `OrotTestWaitLimit.standard`.
    static var waitLimit: Duration?

    /// A case that runs on an installation with a person's records sets this to false. A wait at its limit then
    /// still fails and names its element, and keeps no screen and no text of the app.
    static var keepsEvidence = true

    /// Await the condition itself. Polls are paced by the run loop, and `elements` names what the wait looks at.
    /// Cancellation never reports success and is the caller's own end, so only the limit records a failure here.
    /// Synchronous Apple AX IPC cannot be interrupted. One look that starts after the limit therefore still counts,
    /// so a host that stalled during a read does not turn a screen that is there into a missing one.
    static func wait(
        for conditions: [XCTNSPredicateExpectation], on elements: @autoclosure () -> [XCUIElement],
        cancelled: () -> Bool = { withUnsafeCurrentTask { $0?.isCancelled ?? false } },
        file: StaticString = #filePath, line: UInt = #line,
    ) -> XCTWaiter.Result {
        precondition(!conditions.isEmpty && conditions.allSatisfy { !$0.isInverted })
        var pending = conditions
        let limit = waitLimit ?? OrotTestWaitLimit.standard
        let started = ContinuousClock.now
        /// One line per wait lets a hosted log report how many waits ran and how close the slowest came to the limit.
        func log(_ end: String) {
            print("OROT_UI_WAIT end=\(end) seconds=\(seconds(started.duration(to: .now))) limit=\(seconds(limit)) at=\(place(file, line))")
        }
        while !cancelled() {
            let look = started.duration(to: .now)
            pending.removeAll { condition in
                condition.predicate.evaluate(with: condition.object) && (condition.handler?() ?? true)
            }
            // A synchronous AX read or handler may return after cancellation has arrived.
            guard !cancelled() else { break }
            if pending.isEmpty {
                log("met")
                return .completed
            }
            if look >= limit {
                // The failure ends the case at once and nothing after it runs, so the line comes first.
                log("limit")
                let waited = started.duration(to: .now)
                // Keep the screen before any further read, so it shows what the last look saw.
                if keepsEvidence {
                    UITestWaitEvidence.keep()
                }
                UITestWaitEvidence.endCaseOnFailure()
                XCTFail(failure(waited: waited, limit: limit, elements: elements(), place: place(file, line)), file: file, line: line)
                return .timedOut
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
        }
        log("cancelled")
        return .interrupted
    }

    static func exists(
        _ element: XCUIElement, cancelled: () -> Bool = { withUnsafeCurrentTask { $0?.isCancelled ?? false } },
        file: StaticString = #filePath, line: UInt = #line,
    ) -> Bool {
        // Passing a live element to XCTest can cause extra hierarchy queries unrelated to this condition.
        let condition = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in element.exists }, object: nil)
        return wait(for: [condition], on: [element], cancelled: cancelled, file: file, line: line) == .completed
    }

    /// One snapshot keeps slow reads and lets callers report a known terminal failure immediately.
    static func value(
        _ element: XCUIElement, equals expected: String, rejectingLabelPrefix: String? = nil,
        cancelled: () -> Bool = { withUnsafeCurrentTask { $0?.isCancelled ?? false } },
        file: StaticString = #filePath, line: UInt = #line,
    ) {
        var lastObservation: (label: String, value: String?)?
        let predicate = NSPredicate { _, _ in
            guard let snapshot = try? element.snapshot() else {
                lastObservation = nil
                return false
            }
            lastObservation = (snapshot.label, snapshot.value as? String)
            return snapshot.label == expected || snapshot.value as? String == expected ||
                (rejectingLabelPrefix.map { snapshot.label.hasPrefix($0) } ?? false)
        }
        // Passing a live element to XCTest can cause extra hierarchy queries unrelated to this oracle.
        let condition = XCTNSPredicateExpectation(predicate: predicate, object: nil)
        let settled = wait(for: [condition], on: [element], cancelled: cancelled, file: file, line: line) == .completed
        XCTAssertTrue(settled && (lastObservation?.label == expected || lastObservation?.value == expected),
                      "Expected \(expected); last observation \(String(describing: lastObservation))", file: file, line: line)
    }

    /// Names every element of the wait and says which are missing now; a present one failed another part of the condition.
    private static func failure(waited: Duration, limit: Duration, elements: [XCUIElement], place: String) -> String {
        let missing = elements.filter { !$0.exists }
        let present = elements.filter { element in !missing.contains { $0 === element } }
        let parts = [("missing", missing), ("on screen", present)].filter { !$0.1.isEmpty }
            .map { state, found in "\(state): " + found.map(name).joined(separator: ", ") }
        return "The wait at \(place) ended after \(seconds(waited)) s without its condition (limit \(seconds(limit)) s); "
            + parts.joined(separator: "; ")
    }

    /// XCTest names an identified element. A query by label is only "First Match", so its predicate names it instead.
    private static func name(_ element: XCUIElement) -> String {
        let name = element.description
        guard !name.contains("\""), let predicate = element.debugDescription.components(separatedBy: "matching predicate '").last,
              predicate != element.debugDescription, let end = predicate.range(of: "'\n") else { return name }
        return "\(name) where \(predicate[..<end.lowerBound])"
    }

    private static func place(_ file: StaticString, _ line: UInt) -> String {
        "\(URL(fileURLWithPath: "\(file)").lastPathComponent):\(line)"
    }

    private static func seconds(_ duration: Duration) -> String {
        String(format: "%.1f", Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18)
    }
}

@MainActor
extension XCUIElement {
    /// Shares the completion-based existence policy with callers using a fluent element query.
    func waitForAppearance(file: StaticString = #filePath, line: UInt = #line) -> Bool {
        UITestConditions.exists(self, file: file, line: line)
    }
}
