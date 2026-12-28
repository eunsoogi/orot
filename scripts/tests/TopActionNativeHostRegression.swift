import UIKit

/// Lays out the shipping date sheet and document viewer with real UIKit through Mac
/// Catalyst and reads the frames back: the buttons are on the shared line over the
/// content, and at its start no title, control or document is under one of them.
@main
@MainActor
struct TopActionNativeHostRegression {
    typealias Rule = FloatingTopActionGeometry
    static let texts: [(UIContentSizeCategory, CGFloat, CGFloat)] = [
        // Text size, its React Native scale, and the top of the buttons below the safe top.
        (.large, 1, 23), (.extraSmall, 0.823, 16), (.extraExtraExtraLarge, 1.353, 25.166),
        (.accessibilityExtraExtraExtraLarge, 3.571, 62.833),
    ]

    static func main() {
        HostWindow.attach(DateSelectionSheetActionHost.self)
        for (category, scale, top) in texts {
            HostWindow.fontScale = scale
            // A page sheet has no safe top; a full window has one, also beside the camera.
            for (width, safeTop) in [(390.0, 0.0), (320, 0), (375, 0), (669, 0), (390, 59), (669, 82)] {
                for notice in [false, true] {
                    verifySheet(width, safeTop, category, top, notice: notice)
                }
                verifyViewer(width, safeTop, category, top)
            }
        }
        HostWindow.fontScale = 1
        verifyRail()
        print("Native top action frames passed")
    }

    static func near(_ value: CGFloat, _ expected: CGFloat, _ name: String) {
        precondition(abs(value - expected) <= 0.5, "\(name): \(value) is not \(expected)")
    }

    /// The controller in a window of this size, with its safe top and text size.
    static func show(_ controller: UIViewController, _ width: CGFloat, _ safeTop: CGFloat, _ category: UIContentSizeCategory) -> UIView {
        let window = UIView(frame: CGRect(x: 0, y: 0, width: width, height: 844))
        let root = UIViewController()
        root.addChild(controller)
        controller.traitOverrides.preferredContentSizeCategory = category
        window.addSubview(controller.view)
        controller.didMove(toParent: root)
        controller.view.frame = window.bounds
        HostWindow.current = window
        for _ in 0 ..< 3 {
            layout(window)
            HostWindow.setSafeTop(safeTop, in: window)
        }
        layout(window)
        return window
    }

    static func layout(_ view: UIView) {
        func mark(_ view: UIView) {
            view.updateTraitsIfNeeded()
            view.setNeedsLayout()
            view.subviews.forEach(mark)
        }
        mark(view)
        view.layoutIfNeeded()
    }

    static func all<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        view.subviews.flatMap { (($0 as? T).map { [$0] } ?? []) + all(type, in: $0) }
    }

    /// Shared line, order, size, gap and trailing space, counted from the safe edge.
    static func verifyRow(_ buttons: [GlassIconButton], in view: UIView, _ ids: [String], _ top: CGFloat, _ name: String) -> [CGRect] {
        precondition(buttons.map(\.actionTestID) == ids, "\(name): \(buttons.map(\.actionTestID))")
        let frames = buttons.map { $0.convert($0.bounds, to: view) }
        for (index, frame) in frames.enumerated() {
            near(frame.minY, top, "\(name) line")
            near(frame.minX, view.bounds.width - 20 - CGFloat(ids.count - index) * 52 + 8, "\(name) button \(index)")
            near(frame.width, 44, "\(name) width")
            near(frame.height, 44, "\(name) height")
        }
        return frames
    }

    static let copy = DateSelectionSheetCopy([
        "title": "기준일", "cancel": "취소", "done": "완료", "preserveOriginal": "합성 원본 값을 그대로 둡니다",
        "invalidTitle": "a", "invalidMessage": "b", "confirm": "c", "previousMonth": "이전 달", "nextMonth": "다음 달",
        "chooseMonthYear": "월과 연도 선택", "expanded": "펼쳐짐", "collapsed": "접힘", "today": "오늘", "monthColumn": "월", "yearColumn": "연도",
    ])!

    static func sheet(notice: Bool, rail: DateSelectionSheetRail? = nil) -> DateSelectionSheetController {
        DateSelectionSheetController(
            initial: CivilDay(string: "2026-12-06")!, bounds: CivilDay.earliest ... CivilDay.latest, hasOriginal: notice,
            showsOriginalNotice: notice, locale: Locale(identifier: "ko-KR"), copy: copy, rail: rail, fullWindow: rail != nil,
        ) { _ in }
    }

    static func verifySheet(_ width: CGFloat, _ safeTop: CGFloat, _ category: UIContentSizeCategory, _ top: CGFloat, notice: Bool) {
        let name = "sheet \(width) safe \(safeTop) \(category.rawValue) notice \(notice)"
        let controller = sheet(notice: notice)
        let window = show(controller, width, safeTop, category)
        let view = controller.view!
        let row = all(FloatingTopActionRow.self, in: view)[0]
        precondition(!row.isHidden && all(NavigationGlassSurfaceView.self, in: view)[0].isHidden, name)
        let frames = verifyRow(row.buttons, in: view, ["date-selection-cancel", "date-selection-done"], safeTop + top, name)
        let calendar = all(DateSelectionCalendarView.self, in: view)[0]
        let scroll = all(UIScrollView.self, in: view).first { calendar.isDescendant(of: $0) }!
        // No strip: what scrolls is visible over the whole width up to the top of the sheet.
        precondition(scroll.frame.minY == 0 && scroll.frame.width == width, "\(name): \(scroll.frame)")
        var parts: [UIView] = [calendar.titleButton.titleLabel!, calendar.previousButton, calendar.nextButton]
        parts += calendar.weekdayLabels as [UIView] + calendar.dayButtons as [UIView]
        parts += all(UILabel.self, in: scroll).filter { $0.text == copy.preserveOriginal } as [UIView]
        for part in parts {
            let frame = part.convert(part.bounds, to: view)
            for button in frames {
                precondition(!frame.insetBy(dx: 0.5, dy: 0.5).intersects(button), "\(name): \(part) at \(frame) is under \(button)")
            }
        }
        let title = calendar.titleButton.titleLabel!
        let month = title.convert(title.bounds, to: view)
        let left = calendar.convert(calendar.bounds, to: view).minX
        let room = frames[0].minX - 8 - left - (category.isAccessibilityCategory ? 0 : 104)
        if notice || room < Rule.titleRoom {
            precondition(month.minY >= frames[0].maxY, "\(name): the month starts below, \(month)")
        } else if month.height < title.font.lineHeight * 1.5 {
            near(month.midY, frames[0].midY, "\(name) month on the line")
        }
        precondition(row.hitTest(CGPoint(x: 10, y: frames[0].midY), with: nil) == nil, "\(name): a touch beside a button passes")
        precondition(row.hitTest(CGPoint(x: frames[0].midX, y: frames[0].midY), with: nil) === row.buttons[0], name)
        withExtendedLifetime(window) {}
    }

    static func pdf() -> Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { context in
            context.beginPage()
            context.beginPage()
        }
    }

    static func viewer(_ content: MedicalDocumentViewerOriginal.Content) -> (UINavigationController, MedicalDocumentLocalFileController) {
        let page = MedicalDocumentLocalFileController { _ in }
        let navigation = UINavigationController(rootViewController: page)
        page.loadViewIfNeeded()
        precondition(page.arm(.init(content: content), canPrepare: { true }, admitPaint: { true }, keepPaint: { true }))
        return (navigation, page)
    }

    static func verifyViewer(_ width: CGFloat, _ safeTop: CGFloat, _ category: UIContentSizeCategory, _ top: CGFloat) {
        for content in [MedicalDocumentViewerOriginal.Content.pdf(pdf()), .text(String(repeating: "합성 문단 ", count: 400))] {
            var isPDF = false
            if case .pdf = content {
                isPDF = true
            }
            let name = "viewer \(width) safe \(safeTop) \(category.rawValue) pdf \(isPDF)"
            let (navigation, page) = viewer(content)
            let window = show(navigation, width, safeTop, category)
            let view = page.view!
            layout(view)
            precondition(navigation.isNavigationBarHidden, "\(name): no bar")
            let chrome = all(MedicalDocumentViewerActionChrome.self, in: view)[0]
            let ids = ["close", "previous", "next"].map { "medical-document-original-\($0)" }
            let frames = verifyRow(all(GlassIconButton.self, in: chrome), in: view, ids, safeTop + top, name)
            let scroll = all(UIScrollView.self, in: view)[0]
            precondition(scroll.frame == view.bounds, "\(name): the document fills the window, \(scroll.frame)")
            let canvas = all(MedicalDocumentViewerPage.self, in: view)[0]
            let start = canvas.convert(canvas.bounds, to: view)
            precondition(start.minY >= frames[0].maxY + 7.5, "\(name): the document starts below, \(start)")
            near(-scroll.contentOffset.y, scroll.adjustedContentInset.top, "\(name) rests at its start")
            near(start.width, width, "\(name) page width")
            precondition(chrome.counter.isHidden == !isPDF, name)
            if isPDF {
                let title = chrome.counter.convert(chrome.counter.bounds, to: view)
                precondition(title.maxY <= start.minY && frames.allSatisfy { !$0.intersects(title) }, "\(name): \(title)")
                if frames[0].minX - 28 >= Rule.titleRoom {
                    near(title.midY, frames[0].midY, "\(name) title on the line")
                }
            }
            // The document reaches under the buttons when it is scrolled.
            if scroll.contentSize.height + scroll.contentInset.top + scroll.contentInset.bottom > scroll.bounds.height + 1 {
                scroll.contentOffset.y = scroll.contentSize.height + scroll.contentInset.bottom - scroll.bounds.height
                layout(view)
                precondition(canvas.convert(canvas.bounds, to: view).minY < start.minY, "\(name) scrolls")
            }
            precondition(isPDF || scroll.contentSize.height > view.bounds.height - safeTop - 40, name)
            withExtendedLifetime(window) {}
        }
    }

    /// A measured rail keeps its actions; nothing of the top row is shown there.
    static func verifyRail() {
        HostWindow.rail = ("right", CGRect(x: 816, y: 42, width: 48, height: 670))
        let rail = DateSelectionSheetRail([
            "side": "right", "laneWidth": 80, "railRightInset": 16, "top": 42, "bottom": 34, "windowWidth": 880, "windowHeight": 844,
        ])!
        let controller = sheet(notice: false, rail: rail)
        let window = show(controller, 880, 34, .large)
        let view = controller.view!
        precondition(all(FloatingTopActionRow.self, in: view)[0].isHidden)
        precondition(!all(NavigationGlassSurfaceView.self, in: view)[0].isHidden)
        let calendar = all(DateSelectionCalendarView.self, in: view)[0]
        let scroll = all(UIScrollView.self, in: view).first { calendar.isDescendant(of: $0) }!
        near(scroll.frame.minY, 34 + 16, "rail body top")
        near(scroll.frame.width, 800, "rail body width")
        near(calendar.convert(calendar.bounds, to: view).minY, 34 + 16 + 12, "rail calendar")
        near(calendar.header.frame.width, calendar.bounds.width, "rail month row")
        precondition(calendar.nextButton.convert(calendar.nextButton.bounds, to: calendar).maxX > calendar.bounds.width - 1)
        let surface = all(NavigationGlassSurfaceView.self, in: view)[0]
        precondition(surface.scrollRailPlan == nil)
        let originalIDs = ["page:date-selection-cancel", "page:date-selection-done"]
        precondition((surface.actions as? [[String: Any]])?.compactMap { $0["id"] as? String } == originalIDs)
        /// Use the real shipping plan over a measured 47pt aperture, not an invented menu.
        func shorten(to height: CGFloat) {
            HostWindow.rail = ("right", CGRect(x: 816, y: 42, width: 48, height: height))
            controller.updateRail(DateSelectionSheetRail([
                "side": "right", "laneWidth": 80, "railRightInset": 16, "top": 42,
                "bottom": 844 - 42 - height, "windowWidth": 880, "windowHeight": 844,
            ]))
            layout(view)
            layout(view)
        }
        shorten(to: 47)
        precondition(!surface.isHidden && all(FloatingTopActionRow.self, in: view)[0].isHidden)
        precondition(surface.scrollRailPlan?["pages"] as? [[String]] == originalIDs.map { [$0] })
        let clip = surface.scrollRailPlan?["clip"] as? [String: CGFloat]
        precondition(clip?["height"] == 47 && clip?["width"] == 48 && clip?["x"] == 816)
        shorten(to: 43)
        precondition(surface.scrollRailPlan == nil && surface.actions.count == 0)
        precondition(all(FloatingTopActionRow.self, in: view)[0].isHidden)
        // The rail goes away while the sheet is open: the same actions come to the top.
        HostWindow.rail = ("bottom", .zero)
        controller.updateRail(nil)
        layout(view)
        layout(view)
        precondition(!all(FloatingTopActionRow.self, in: view)[0].isHidden)
        precondition(all(NavigationGlassSurfaceView.self, in: view)[0].isHidden)
        near(scroll.frame.minY, 0, "top body")
        withExtendedLifetime(window) {}
        HostWindow.rail = nil
    }
}
