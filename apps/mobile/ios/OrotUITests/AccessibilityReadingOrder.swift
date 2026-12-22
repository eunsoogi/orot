import XCTest

/// Reads elements in the order an assistive reader reaches them.
/// An index-bound query lists shallow elements first, so a deeply nested editor would wrongly appear after later controls.
@MainActor
enum AccessibilityReadingOrder {
    /// Finish each container before its next sibling, as the accessibility tree does.
    static func elements(in root: any XCUIElementSnapshot, matching identifiers: [String]) -> [any XCUIElementSnapshot] {
        let own = identifiers.contains(root.identifier) ? [root] : []
        return own + root.children.flatMap { elements(in: $0, matching: identifiers) }
    }

    /// Name each target that `root` does not hold exactly once. React Native can flatten a tagged view, which leaves it
    /// without children, so an empty result means a wrong root and not a wrong order.
    static func miscounted(_ identifiers: [String], in observed: [String]) -> [String] {
        identifiers.compactMap { identifier in
            let count = observed.filter { $0 == identifier }.count
            return count == 1 ? nil : "\(identifier) x\(count)"
        }
    }
}
