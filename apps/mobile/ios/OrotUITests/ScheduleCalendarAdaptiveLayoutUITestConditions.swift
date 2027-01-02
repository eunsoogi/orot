import XCTest

/// Compares Schedule's reported plan with native panel, viewport and rail frames.
@MainActor
enum ScheduleCalendarAdaptiveLayoutUITestConditions {
    struct LayoutEvidence {
        let width: Double
        let columns: Int
    }

    /// The weekday strip has the same native frame before and after real vertical scrolling.
    static func assertWeekdaysStayPinned(_ app: XCUIApplication) {
        let weekdays = UITestConditions.element(app, "calendar-weekday-row")
        XCTAssertTrue(weekdays.waitForAppearance())
        let frame = weekdays.frame
        let scroll = UITestConditions.element(app, "calendar-screen")
        scroll.swipeUp()
        XCTAssertEqual(weekdays.frame, frame)
        scroll.swipeDown()
        XCTAssertEqual(weekdays.frame, frame)
        XCTAssertFalse(UITestConditions.element(app, "calendar-next-month").exists)
    }

    static func waitForLayout(
        _ app: XCUIApplication,
        afterWidth previousWidth: Double?,
    ) throws -> LayoutEvidence {
        var observed: LayoutEvidence?
        let ready = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in
                guard let layout = readLayout(app),
                      layout.width > 0,
                      previousWidth.map({ abs(layout.width - $0) > 0.5 }) ?? true
                else { return false }
                observed = layout
                return true
            },
            object: nil,
        )
        XCTAssertEqual(
            UITestConditions.wait(for: [ready], on: [UITestConditions.element(app, "schedule-continuous-calendar"), UITestConditions.element(app, "calendar-screen")]),
            .completed,
            "The active Schedule columns must report their measured width",
        )
        return try XCTUnwrap(observed)
    }

    static func assertPanelFramesFit(
        _ app: XCUIApplication,
        layout: LayoutEvidence,
        file: StaticString,
        line: UInt,
    ) {
        let viewport = UITestConditions.element(app, "navigation-content-region")
        let host = UITestConditions.element(app, "schedule-continuous-calendar")
        let primary = UITestConditions.element(app, "calendar-screen")
        let selection = UITestConditions.element(app, "calendar-selection")
        let secondary = selection
        XCTAssertTrue(viewport.exists && !viewport.frame.isEmpty, app.debugDescription, file: file, line: line)
        XCTAssertTrue(host.exists && !host.frame.isEmpty, app.debugDescription, file: file, line: line)
        XCTAssertTrue(primary.exists && !primary.frame.isEmpty, app.debugDescription, file: file, line: line)
        XCTAssertLessThanOrEqual(host.frame.width, viewport.frame.width + 0.5, file: file, line: line)
        XCTAssertGreaterThanOrEqual(primary.frame.minX, viewport.frame.minX - 0.5, file: file, line: line)
        XCTAssertLessThanOrEqual(primary.frame.maxX, viewport.frame.maxX + 0.5, file: file, line: line)
        if secondary.exists {
            XCTAssertGreaterThanOrEqual(secondary.frame.minX, viewport.frame.minX - 0.5, file: file, line: line)
            XCTAssertLessThanOrEqual(secondary.frame.maxX, viewport.frame.maxX + 0.5, file: file, line: line)
            XCTAssertLessThanOrEqual(primary.frame.maxY, secondary.frame.minY + 0.5, file: file, line: line)
        }

        if UITestConditions.element(app, "navigation-right-rail").exists {
            do {
                // Measure UIKit's bar after reparenting, not the React event placeholder.
                let rail = try NavigationUITestConditions.navigationAction(app, "navigation-tab-schedule").toolbar
                XCTAssertEqual(rail.frame.width, 48, accuracy: 0.5, file: file, line: line)
                XCTAssertLessThanOrEqual(viewport.frame.maxX, rail.frame.minX + 0.5, file: file, line: line)
                XCTAssertFalse(primary.frame.intersects(rail.frame), file: file, line: line)
                if secondary.exists {
                    XCTAssertFalse(secondary.frame.intersects(rail.frame), file: file, line: line)
                }
            } catch {
                XCTFail("The native Schedule rail is unavailable: \(error)", file: file, line: line)
            }
        }
        assertCircularControls(app, file: file, line: line)
        XCTAssertEqual(layout.columns, 1, "Schedule must use one measured region", file: file, line: line)
    }

    /// Measure painted date faces separately from their full-column Pressable targets.
    /// Keep all frames in one snapshot so a reflow cannot mix geometry from different layouts.
    private static func assertCircularControls(
        _ app: XCUIApplication,
        file: StaticString,
        line: UInt,
    ) {
        guard let snapshot = try? app.snapshot() else {
            XCTFail("Calendar native frames are unavailable", file: file, line: line)
            return
        }
        // A single hierarchy snapshot binds every comparison to the same layout instant.
        var frames: [String: CGRect] = [:]
        func collect(_ element: XCUIElementSnapshot) {
            if element.identifier.hasPrefix("calendar-") {
                frames[element.identifier] = element.frame
            }
            for child in element.children {
                collect(child)
            }
        }
        collect(snapshot)
        let faces = frames.filter { $0.key.hasPrefix("calendar-day-face-") }
            .map { (identifier: $0.key, frame: $0.value) }
            .sorted { $0.identifier < $1.identifier }
        var targets: [(identifier: String, frame: CGRect)] = []
        for face in faces {
            let dateIdentifier = face.identifier.replacingOccurrences(of: "calendar-day-face-", with: "calendar-day-")
            guard let targetFrame = frames[dateIdentifier] else {
                XCTFail("Missing date target: \(dateIdentifier)", file: file, line: line)
                continue
            }
            targets.append((identifier: dateIdentifier, frame: targetFrame))
            XCTAssertGreaterThanOrEqual(targetFrame.width, 44, dateIdentifier, file: file, line: line)
            XCTAssertGreaterThanOrEqual(targetFrame.height, 44, dateIdentifier, file: file, line: line)
            XCTAssertTrue(
                targetFrame.insetBy(dx: -0.5, dy: -0.5).contains(face.frame),
                "The visible date face must stay inside its Pressable target: \(dateIdentifier)",
                file: file,
                line: line,
            )
        }
        let observed = (faces + targets).map { "\($0.identifier): \($0.frame)" }.joined(separator: "\n")
        XCTContext.runActivity(named: "Calendar circular-control native frames") { activity in
            let attachment = XCTAttachment(string: observed)
            attachment.lifetime = .keepAlways
            activity.add(attachment)
        }
        XCTAssertFalse(faces.isEmpty, "Date faces must expose their native frames", file: file, line: line)
        XCTAssertEqual(targets.count, faces.count, "Every visible date face must have one measured date target", file: file, line: line)
        for element in faces {
            let frame = element.frame
            XCTAssertFalse(frame.isEmpty, element.identifier, file: file, line: line)
            XCTAssertEqual(frame.width, frame.height, accuracy: 0.5, element.identifier, file: file, line: line)
        }
    }

    static func changeOrientation(
        _ app: XCUIApplication,
        to orientation: UIDeviceOrientation,
        after previousFrame: CGRect,
    ) throws -> CGRect {
        XCUIDevice.shared.orientation = orientation
        var observedFrame: CGRect?
        let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
        let changed = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in
                let frame = app.frame
                guard !frame.isEmpty,
                      (frame.width > frame.height) == landscape,
                      abs(frame.width - previousFrame.width) > 0.5 ||
                      abs(frame.height - previousFrame.height) > 0.5
                else { return false }
                observedFrame = frame
                return true
            },
            object: nil,
        )
        XCTAssertEqual(
            UITestConditions.wait(for: [changed], on: [app]),
            .completed,
            "The active window must report the requested orientation",
        )
        return try XCTUnwrap(observedFrame)
    }

    private static func readLayout(_ app: XCUIApplication) -> LayoutEvidence? {
        let calendar = UITestConditions.element(app, "schedule-continuous-calendar")
        let viewport = UITestConditions.element(app, "calendar-screen")
        guard calendar.exists, viewport.exists, !viewport.frame.isEmpty else { return nil }
        return LayoutEvidence(width: Double(calendar.frame.width), columns: 1)
    }
}
