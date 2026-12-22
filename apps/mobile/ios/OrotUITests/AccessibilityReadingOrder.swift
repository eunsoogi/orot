import XCTest

/// Reads elements in the order of the app's accessibility tree: every container is finished before its next sibling.
/// `allElementsBoundByIndex` cannot show this order. It returns shallow elements first, so a control nested one level
/// deeper is listed after controls that follow it on screen.
@MainActor
enum AccessibilityReadingOrder {
    static func elements(in root: any XCUIElementSnapshot, matching identifiers: [String]) -> [any XCUIElementSnapshot] {
        let own = identifiers.contains(root.identifier) ? [root] : []
        return own + root.children.flatMap { elements(in: $0, matching: identifiers) }
    }
}
