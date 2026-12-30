import XCTest

/// Films the start of the real app over saved synthetic records with every At a Glance widget selected.
/// What the first display shows must be what is still shown after every read has answered.
final class OverviewFirstDisplayUITests: OrotFailFastTestCase {
    /// One screen at one pixel per point.
    private struct Frame {
        let at: TimeInterval
        let width: Int
        let pixels: [UInt8]
        let screenshot: XCUIScreenshot
        var height: Int {
            pixels.count / 4 / width
        }

        /// Pixels that a person could tell apart, in one part of the screen.
        func changes(from other: Frame, in area: CGRect) -> Int {
            guard other.pixels.count == pixels.count else { return .max }
            let area = area.integral.intersection(CGRect(x: 0, y: 0, width: width, height: height))
            return (Int(area.minY) ..< Int(area.maxY)).reduce(0) { count, y in
                count + (Int(area.minX) ..< Int(area.maxX)).count { x in
                    let index = (y * width + x) * 4
                    return (0 ..< 3).contains { abs(Int(pixels[index + $0]) - Int(other.pixels[index + $0])) > 24 }
                }
            }
        }
    }

    /// The page and the navigation, without the system's own clock. A rail shares its column with that clock.
    private struct Areas {
        let page, navigation: CGRect
    }

    /// Antialiased edges may differ by a few pixels while nothing moved.
    private static let noise = 24

    @MainActor
    func testNothingChangesAfterTheFirstDisplayOfSavedWidgets() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        // The first start stores what later starts show at once, such as the last workout answer.
        try open(app)
        app.buttons["first-display-start"].tap()
        let overview = UITestConditions.element(app, "navigation-tab-overview")
        FirstRunOnboardingUITestConditions.skipRecordSync(app, before: overview)
        XCTAssertTrue(UITestConditions.exists(overview))
        XCTAssertTrue(UITestConditions.exists(UITestConditions.element(app, "overview-metric-grid")))
        settle()
        app.terminate()

        try open(app)
        app.buttons["first-display-start"].tap()
        let film = try film(for: 14)
        let last = try XCTUnwrap(film.last), areas = areas(app)
        // The splash covers the navigation, so its first match with the end is the first display.
        let shown = try XCTUnwrap(film.firstIndex { $0.changes(from: last, in: areas.navigation) <= Self.noise })
        for frame in film[shown...] {
            attach(frame.screenshot, String(format: "display-%.2fs", frame.at))
        }
        XCTAssertGreaterThan(shown, 0, "The film must start before the first display")
        let changes = film[shown...].map { (at: $0.at, pixels: $0.changes(from: last, in: areas.page)) }
        print("OROT_FIRST_DISPLAY \(changes)")
        XCTAssertTrue(changes.allSatisfy { $0.pixels <= Self.noise }, "Pixels that differ from the settled display: \(changes)")
        app.terminate()

        // The rest of the page is below the screen. Its elements must keep their text, state and place too.
        try open(app)
        app.buttons["first-display-start"].tap()
        let first = try elements(app)
        settle()
        let settled = try elements(app)
        let gone = first.filter { !settled.contains($0) }, new = settled.filter { !first.contains($0) }
        XCTAssertTrue(gone.isEmpty && new.isEmpty, "Only at first: \(gone.joined(separator: "\n"))\nOnly later: \(new.joined(separator: "\n"))")
        XCTAssertGreaterThan(settled.count, 20)
    }

    @MainActor
    private func open(_ app: XCUIApplication) throws {
        app.launchArguments = [
            "-OROT_TEST_SCENARIO", "route-responsiveness", "-OROT_TEST_FIRST_DISPLAY", "YES",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
        app.launch()
        let start = app.buttons["first-display-start"]
        XCTAssertTrue(FixtureSetupUITestConditions.wait(in: app, on: [start], until: { start.isHittable }))
    }

    @MainActor
    private func areas(_ app: XCUIApplication) -> Areas {
        let window = app.windows.firstMatch.frame
        let tabs = ["overview", "diet", "records"].map { UITestConditions.element(app, "navigation-tab-\($0)").frame }
        let navigation = tabs.dropFirst().reduce(tabs[0]) { $0.union($1) }
        let rail = navigation.height > navigation.width
        let top = rail ? window.minY : window.minY + window.height * 0.08
        let right = rail ? navigation.minX : window.maxX
        return Areas(
            page: CGRect(x: window.minX, y: top, width: right - window.minX, height: window.maxY - 20 - top),
            navigation: navigation,
        )
    }

    /// Every outside read ends or gives up within ten seconds.
    @MainActor
    private func settle() {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 11))
    }

    /// Screenshots do not wait for the app, so the splash and the first display are both seen. Equal frames are kept once.
    @MainActor
    private func film(for seconds: TimeInterval) throws -> [Frame] {
        let started = ProcessInfo.processInfo.systemUptime
        var frames: [Frame] = []
        while true {
            let at = ProcessInfo.processInfo.systemUptime - started
            let frame = try sample(XCUIScreen.main.screenshot(), at: at)
            if frames.last.map({ frame.pixels != $0.pixels }) ?? true {
                frames.append(frame)
            }
            if at > seconds {
                return frames
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.02))
        }
    }

    @MainActor
    private func sample(_ screenshot: XCUIScreenshot, at: TimeInterval) throws -> Frame {
        let image = try XCTUnwrap(screenshot.image.cgImage)
        let width = Int(screenshot.image.size.width), height = Int(screenshot.image.size.height)
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue,
        ))
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return Frame(at: at, width: width, pixels: pixels, screenshot: screenshot)
    }

    /// Reads the page once it is there. The workout row names its loading while nothing is stored for it, so it is left out.
    @MainActor
    private func elements(_ app: XCUIApplication) throws -> [String] {
        let page = UITestConditions.element(app, "overview-overview-sections")
        XCTAssertTrue(UITestConditions.exists(page))
        var lines: [String] = []
        func visit(_ node: XCUIElementSnapshot) {
            guard !node.identifier.contains("workout") else { return }
            if !node.identifier.isEmpty || !node.label.isEmpty {
                lines.append("\(node.elementType.rawValue) \(node.identifier) \(node.label) \(node.value ?? "") \(node.isEnabled) \(node.frame)")
            }
            node.children.forEach(visit)
        }
        try visit(page.snapshot())
        return lines
    }

    private func attach(_ screenshot: XCUIScreenshot, _ name: String) {
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
