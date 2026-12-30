import XCTest

/// Starts the real app over saved synthetic records with every At a Glance widget selected. `FirstDisplayFilm` films the
/// window inside the app at the refresh rate of the display, from the first frame without the splash until every read has
/// answered. Each cold start films another part of the page, so the widgets below the first screen are seen as frames too.
final class OverviewFirstDisplayUITests: OrotFailFastTestCase {
    private struct Film: Decodable {
        struct Change: Decodable {
            let ms: Double
            let pixels, x, y, width, height: Int
        }

        let pictures: Int
        let longestGapMs: Double
        let splashReturns: Int
        let changes: [Change]
        let widgets: [String]
        let showsEnd: Bool
        let momentsMs: [String: Double]
        let files: [String]
    }

    @MainActor
    func testNothingChangesAfterTheFirstDisplayOfSavedWidgets() throws {
        let app = XCUIApplication()
        defer { UITestConditions.terminateStandaloneApp(app) }
        // The first start stores what later starts show at once, such as the last workout answer.
        app.launchArguments = arguments(position: 0)
        app.launch()
        FirstRunOnboardingUITestConditions.skipRecordSync(app, before: UITestConditions.element(app, "navigation-tab-overview"))
        _ = try film(app)
        var end = false
        for position in 0 ..< 12 where !end {
            app.terminate()
            app.launchArguments = arguments(position: position)
            app.launch()
            let film = try film(app)
            end = film.showsEnd
            for file in film.files {
                attach(file)
            }
            XCTAssertTrue(film.changes.isEmpty, "Part \(position) differs from the settled display: \(film.changes)")
            XCTAssertEqual(film.splashReturns, 0)
            XCTAssertGreaterThan(film.pictures, 60)
            for widget in ["sleep", "heartRate", "bodyMass", "steps", "workouts", "bloodPressure", "possibilities", "healthPatterns", "dailyReport", "nextVisit", "visitQuestions"] {
                XCTAssertTrue(film.widgets.contains(widget), "\(widget) is not on the page")
            }
        }
        XCTAssertTrue(end, "The end of the page was not filmed")
    }

    private func arguments(position: Int) -> [String] {
        [
            "-OROT_TEST_SCENARIO", "route-responsiveness", "-OROT_TEST_FIRST_DISPLAY", "\(position)",
            "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR",
        ]
    }

    @MainActor
    private func film(_ app: XCUIApplication) throws -> Film {
        let result = UITestConditions.element(app, "first-display-film")
        XCTAssertTrue(result.waitForExistence(timeout: 90), "The film did not end")
        print("OROT_FIRST_DISPLAY \(result.label)")
        return try JSONDecoder().decode(Film.self, from: Data(result.label.utf8))
    }

    private func attach(_ file: String) {
        guard let image = UIImage(contentsOfFile: file) else { return }
        let attachment = XCTAttachment(image: image)
        attachment.name = URL(fileURLWithPath: file).lastPathComponent
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
