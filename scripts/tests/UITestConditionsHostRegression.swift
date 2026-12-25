import Foundation

/// Exercise actual helper code with controlled scheduling, including responses beyond the removed budget.
/// Negative conditions end only through explicit cancellation and must never report successful completion.
@main
enum UITestConditionsHostRegression {
    /// A match that is never accepted ends as a failed case instead of running until the job is stopped.
    private static let readLimit = 200

    @MainActor
    static func main() throws {
        var failed = 0
        let cases: [(String, [UIObservationFrame], TimeInterval, Bool)] = [
            ("label matches", [.init(at: 0, label: "completed")], 0.25, true),
            ("value fallback matches", [.init(at: 0, label: "status", value: "completed")], 0.25, true),
            ("mismatch remains failure", [.init(at: 0, label: "recording", value: "recording")], 0.25, false),
            ("missing remains failure", [.init(at: 0, label: "completed", present: false)], 0.25, false),
            ("read error remains failure", [.init(at: 0, label: "completed", unavailable: true)], 0.25, false),
            ("match before deadline", [.init(at: 0, label: "recording"), .init(at: 29, label: "completed")], 0.25, true),
            ("slow completion", [.init(at: 0, label: "recording"), .init(at: 30.5, label: "completed")], 0.25, true),
            ("slow successful read", [.init(at: 0, label: "completed")], 31, true),
            ("slow reads match in time", [.init(at: 0, label: "recording"), .init(at: 22, label: "completed")], 7, true),
            ("slow reads observe completion", [.init(at: 0, label: "recording"), .init(at: 30, label: "completed")], 7, true),
        ]
        for (name, frames, cost, expected) in cases {
            UIObservationHost.reset()
            let element = XCUIElement(frames, readCost: cost)
            UITestConditions.value(element, equals: "completed", cancelled: { element.reads["snapshot", default: 0] >= (expected ? readLimit : 3) })
            let actual = UIObservationHost.failures.isEmpty
            let separateReads = ["exists", "label", "value", "description"].reduce(0) { $0 + element.reads[$1, default: 0] }
            let passed = actual == expected && separateReads == 0 &&
                element.reads["snapshot", default: 0] > 0 && UIObservationHost.expectationObjects == 0
            if !passed {
                failed += 1
            }
            try report(name, passed: passed, expected: expected, actual: actual, element: element)
        }
        // Cancellation can arrive during synchronous AX IPC, even when that read matches.
        UIObservationHost.reset()
        let cancelledElement = XCUIElement([.init(at: 0, label: "completed")], readCost: 31)
        UITestConditions.value(cancelledElement, equals: "completed", cancelled: { cancelledElement.reads["snapshot", default: 0] >= 1 })
        let cancelledPassed = UIObservationHost.failures.count == 1
        if !cancelledPassed {
            failed += 1
        }
        try report("matching read cancelled during observation", passed: cancelledPassed, expected: false,
                   actual: UIObservationHost.failures.isEmpty, element: cancelledElement)
        for cost in [0.25, 31.0] {
            UIObservationHost.reset()
            let element = XCUIElement([.init(at: 0, label: "present")], readCost: cost)
            let actual = UITestConditions.exists(element, cancelled: { element.reads.values.reduce(0, +) >= readLimit })
            let expected = true
            let passed = actual == expected && element.reads["exists", default: 0] == 1 &&
                element.reads["waitForExistence", default: 0] == 0
            if !passed {
                failed += 1
            }
            try report("existence read cost \(cost)", passed: passed, expected: expected, actual: actual, element: element)
        }
        try limits(&failed)
        if failed > 0 {
            FileHandle.standardError.write(Data("\(failed) controlled observation contracts failed\n".utf8))
            exit(1)
        }
    }

    /// The end of a wait whose element never appears, and the waits that must not end there.
    @MainActor
    private static func limits(_ failed: inout Int) throws {
        let never = UIObservationFrame(at: 0, label: "", present: false)
        let cases: [(name: String, frames: [UIObservationFrame], readCost: TimeInterval, limit: Duration?, ends: ClosedRange<Double>?)] = [
            ("an element that never appears ends at the default limit", [never], 0.25, nil, 180 ... 183),
            ("an element that appears late passes", [never, .init(at: 170, label: "late")], 0.25, nil, nil),
            ("the first look after a stalled read passes", [never, .init(at: 205, label: "late")], 200, nil, nil),
            ("a shorter limit of the case is kept", [never, .init(at: 100, label: "late")], 0.25, .seconds(90), 90 ... 93),
            ("a longer limit of the case is kept", [never, .init(at: 250, label: "late")], 0.25, .seconds(300), nil),
        ]
        for (name, frames, readCost, limit, ends) in cases {
            UIObservationHost.reset()
            UITestConditions.waitLimit = limit
            defer { UITestConditions.waitLimit = nil }
            let element = XCUIElement(frames, readCost: readCost)
            let appeared = UITestConditions.exists(element)
            let failures = UIObservationHost.failures
            var passed = appeared == (ends == nil) && failures.count == (ends == nil ? 0 : 1) &&
                UIObservationHost.evidence == failures.count && UIObservationHost.endedCases == failures.count
            let lines = ends == nil ? UIObservationHost.waitLines : UIObservationHost.waitLinesAtFailure
            passed = passed && lines.count == 1 && lines[0].hasPrefix("OROT_UI_WAIT end=\(ends == nil ? "met" : "limit") ")
            if let ends, let message = failures.first {
                // The failure names the element and says how long the wait really ran.
                let waited = message.components(separatedBy: "ended after ").last.flatMap { Double($0.prefix { $0 != " " }) }
                passed = passed && message.contains("missing: \"awaited-element\" Any") && waited.map(ends.contains) == true
            }
            if !passed {
                failed += 1
            }
            try report(name, passed: passed, expected: ends == nil, actual: appeared, element: element)
        }
        // On an installation with a person's records the wait still fails and names its element, and keeps no screen.
        UIObservationHost.reset()
        UITestConditions.keepsEvidence = false
        let appeared = UITestConditions.exists(XCUIElement([never]))
        UITestConditions.keepsEvidence = true
        if appeared || UIObservationHost.evidence != 0 || UIObservationHost.endedCases != 1 || UIObservationHost.failures.count != 1 ||
            UIObservationHost.failures.first?.contains("missing: \"awaited-element\" Any") != true
        {
            failed += 1
        }
        // A caller that ends its own wait reports that itself, so the wait adds no failure and no evidence.
        UIObservationHost.reset()
        let ended = UITestConditions.exists(XCUIElement([never]), cancelled: { UIObservationHost.time >= 45 })
        if ended || !UIObservationHost.failures.isEmpty || UIObservationHost.evidence > 0 ||
            UIObservationHost.waitLines.map({ $0.hasPrefix("OROT_UI_WAIT end=cancelled ") }) != [true]
        {
            failed += 1
        }
    }

    @MainActor
    private static func report(_ name: String, passed: Bool, expected: Bool, actual: Bool, element: XCUIElement) throws {
        let payload: [String: Any] = [
            "case": name, "passed": passed, "expectedMatch": expected, "actualMatch": actual,
            "virtualElapsedSeconds": UIObservationHost.time, "reads": element.reads,
            "liveExpectationObjects": UIObservationHost.expectationObjects,
            "assertionFailures": UIObservationHost.failures.count,
        ]
        let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        Swift.print(String(decoding: data, as: UTF8.self))
    }
}
