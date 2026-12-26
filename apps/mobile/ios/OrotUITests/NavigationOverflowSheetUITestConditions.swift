import XCTest

/// Reveals only an overflow item inside its actual system sheet's scroll view.
@MainActor
enum NavigationOverflowSheetUITestConditions {
    static func reveal(_ item: XCUIElement, label: String, in app: XCUIApplication) {
        guard item.exists, !item.isHittable else { return }
        let sheets = app.sheets.allElementsBoundByIndex.filter { $0.buttons[label].exists }
        XCTAssertEqual(sheets.count, 1, "The overflow item must belong to one actual sheet")
        guard let sheet = sheets.first, sheets.count == 1 else { return }
        let scrolls = sheet.scrollViews.allElementsBoundByIndex.filter { $0.buttons[label].exists }
        XCTAssertEqual(scrolls.count, 1, "The overflow item must belong to one sheet scroll view")
        guard let scroll = scrolls.first, scrolls.count == 1 else { return }
        // The bounded existing reveal checks the real target and only scrolls its owner.
        UITestConditions.scrollTo(item, in: scroll)
    }
}

@MainActor
extension NavigationPageActionUITestConditions {
    static func pageAction(_ app: XCUIApplication, id: String, label: String) -> XCUIElement {
        lookupPageAction(app, id: id, label: label) ?? app.buttons.matching(identifier: id).firstMatch
    }

    private static func lookupPageAction(_ app: XCUIApplication, id: String, label: String, lookupDiagnostics: XCTestCase? = nil) -> XCUIElement? {
        let direct = app.buttons.matching(identifier: id).firstMatch
        let overflow = app.buttons["navigation-page-action-overflow"]
        var capturedLookupMiss = false
        // Keyboard reflow can leave a stale accessibility node after the dock moves an action into More.
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let directExists = direct.exists
            if directExists, direct.isHittable {
                return true
            }
            let overflowExists = overflow.exists
            if overflowExists, overflow.isHittable {
                return true
            }
            // Capture the first miss inside the wait because a canceled runner may never reach teardown.
            if let lookupDiagnostics, !capturedLookupMiss {
                capturedLookupMiss = true
                print("OROT_TEST_PAGE_ACTION_LOOKUP_MISS id=\(id) directExists=\(directExists) overflowExists=\(overflowExists) neitherHittable=true")
                _ = NavigationUITestConditions.observationSnapshot(app, testCase: lookupDiagnostics, attachmentName: "page-action-lookup-miss-native")
                let hierarchy = XCTAttachment(string: app.debugDescription)
                hierarchy.name = "page-action-lookup-miss-hierarchy"
                hierarchy.lifetime = .keepAlways
                lookupDiagnostics.add(hierarchy)
            }
            return false
        }, object: nil)
        // The focused recording probe already captures the first miss. Fail that journey if the rail never returns.
        let result = lookupDiagnostics == nil
            ? UITestConditions.wait(for: [ready], on: [direct, overflow])
            : XCTWaiter.wait(for: [ready], timeout: 8)
        guard result == .completed else {
            XCTFail("Page action \(id) and its overflow did not become hittable: \(result)")
            return nil
        }
        if direct.exists, direct.isHittable {
            return direct
        }
        XCTAssertTrue(overflow.exists && overflow.isHittable, app.debugDescription)
        overflow.tap()
        let item = app.buttons[label]
        XCTAssertTrue(UITestConditions.exists(item), app.debugDescription)
        NavigationOverflowSheetUITestConditions.reveal(item, label: label, in: app)
        XCTAssertGreaterThanOrEqual(item.frame.width, 44)
        XCTAssertGreaterThanOrEqual(item.frame.height, 44)
        return item
    }

    static func tap(_ app: XCUIApplication, id: String, label: String) {
        let target = pageAction(app, id: id, label: label)
        XCTAssertTrue(target.exists && target.isHittable, app.debugDescription)
        target.tap()
    }

    static func tap(_ app: XCUIApplication, id: String, label: String, lookupDiagnostics: XCTestCase) throws {
        guard let target = lookupPageAction(app, id: id, label: label, lookupDiagnostics: lookupDiagnostics),
              target.exists, target.isHittable
        else {
            throw LookupError.actionUnavailable(id)
        }
        target.tap()
    }

    private enum LookupError: Error {
        case actionUnavailable(String)
    }
}
