import UIKit

/// Where the document goes for the buttons that are shown now.
struct MedicalDocumentViewerPlacement: Equatable {
    let frame: CGRect
    /// What the start of the document leaves free. It scrolls away with the document.
    var insets = UIEdgeInsets.zero
    /// Size of a page of plain text, and the width of a page of a file.
    let page: CGSize
    /// The page count as the title of the document, in window points at its start.
    var title: CGRect?

    /// Beside a side rail the document keeps a lane of its own.
    init(lane: CGRect, titleHeight: CGFloat = 0) {
        frame = lane
        page = lane.size
        if titleHeight > 0 {
            title = CGRect(x: 0, y: 0, width: lane.width, height: titleHeight)
            insets.top = titleHeight + FloatingTopActionGeometry.gap
        }
    }

    /// Without a rail the document fills the window under the floating buttons. The title
    /// shares their line while enough room is left, and otherwise starts below them.
    init(bounds: CGRect, safe: CGRect, line: CGFloat, buttons: [CGRect], titleHeight: CGFloat) {
        typealias Rule = FloatingTopActionGeometry
        frame = bounds
        page = safe.size
        let below = Rule.clearance(line: line)
        let left = safe.minX + Rule.trailing
        let room = (buttons.first?.minX ?? safe.maxX) - Rule.gap - left
        var start = below
        if titleHeight > 0 {
            if room >= Rule.titleRoom {
                title = CGRect(x: left, y: safe.minY + line - titleHeight / 2, width: room, height: titleHeight)
                start = max(below, line + titleHeight / 2 + Rule.gap)
            } else {
                title = CGRect(x: left, y: safe.minY + below, width: safe.width - 2 * Rule.trailing, height: titleHeight)
                start = below + titleHeight + Rule.gap
            }
        }
        insets = UIEdgeInsets(
            top: safe.minY - bounds.minY + start, left: safe.minX - bounds.minX,
            bottom: bounds.maxY - safe.maxY, right: bounds.maxX - safe.maxX,
        )
    }
}

extension MedicalDocumentViewerActionChrome {
    enum Action: String, CaseIterable {
        case close, previous, next
        var identifier: String {
            "medical-document-original-\(rawValue)"
        }

        var label: String {
            switch self {
            case .close: "닫기"
            case .previous: "이전 페이지"
            case .next: "다음 페이지"
            }
        }

        var symbol: String {
            switch self {
            case .close: "xmark"
            case .previous: "chevron.left"
            case .next: "chevron.right"
            }
        }
    }

    struct PageControls: Equatable {
        var previous: Bool
        var next: Bool
        var counter: String?
        func allows(_ action: Action) -> Bool {
            switch action {
            case .close: true
            case .previous: previous
            case .next: next
            }
        }
    }
}
