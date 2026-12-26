import XCTest

/// What a wait leaves behind when it reaches its limit. Fixture cases show synthetic data only;
/// a case on an existing installation turns this off with `UITestConditions.keepsEvidence`.
@MainActor
enum UITestWaitEvidence {
    /// The attachments belong to the running case, so its result keeps them without a reference to the case.
    static func keep() {
        XCTContext.runActivity(named: "Screen at the end of the wait") { activity in
            // The whole screen also shows a system alert that covers the app.
            let screen = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            screen.name = "wait-limit-screen"
            let app = XCUIApplication()
            let elements = XCTAttachment(string: "Application state \(app.state.rawValue)\n" + visibleElements(app))
            elements.name = "wait-limit-visible-elements"
            for attachment in [screen, elements] {
                attachment.lifetime = .keepAlways
                activity.add(attachment)
            }
        }
    }

    /// Later steps need the screen that did not come. Without this, a case that continues after failures
    /// would spend the limit again in each following wait.
    static func endCaseOnFailure() {
        OrotFailFastTestCase.running?.continueAfterFailure = false
    }

    /// Named elements inside the window, in reading order of the tree. A tree that cannot be read is reported as such.
    private static func visibleElements(_ app: XCUIApplication) -> String {
        guard app.state == .runningForeground || app.state == .runningBackground else { return "The app is not running." }
        do {
            let root = try app.snapshot()
            var lines: [String] = []
            func visit(_ element: XCUIElementSnapshot, depth: Int) {
                let value = element.value.map { String(describing: $0) } ?? ""
                if element.frame.intersects(root.frame), !(element.identifier + element.label + value).isEmpty {
                    lines.append(String(repeating: " ", count: depth) +
                        "type \(element.elementType.rawValue) id '\(element.identifier)' label '\(element.label)' value '\(value)' \(element.frame)")
                }
                element.children.forEach { visit($0, depth: depth + 1) }
            }
            visit(root, depth: 0)
            return lines.joined(separator: "\n")
        } catch {
            return "The elements could not be read: \(error)"
        }
    }
}
