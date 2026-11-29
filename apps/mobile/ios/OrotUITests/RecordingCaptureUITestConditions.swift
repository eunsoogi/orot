import XCTest

/// Opens the existing capture action through Saved Recordings, not the Records heading.
@MainActor
enum RecordingCaptureUITestConditions {
    static func open(fromRecords app: XCUIApplication) throws {
        let library = UITestConditions.element(app, "records-open-saved-recordings")
        XCTAssertTrue(UITestConditions.exists(library), app.debugDescription)
        if !library.isHittable {
            let scroll = UITestConditions.element(app, "navigation-route-scroll")
            let towardTop = library.frame.midY < scroll.frame.midY
            _ = FormUITestConditions.reveal(library, in: app, scrollID: "navigation-route-scroll", towardTop: towardTop)
        }
        XCTAssertTrue(library.isHittable, app.debugDescription)
        library.tap()
        NavigationUITestConditions.route(app, markers: ["recording-library-panel"])
        NavigationPageActionUITestConditions.tap(app, id: "saved-recordings-new", label: "녹음 시작")
        NavigationUITestConditions.route(app, markers: ["recording-controls-fullscreen"])
    }

    static func returnToRecords(fromCapture app: XCUIApplication) throws {
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["recording-library-panel"])
        try NavigationUITestConditions.tapNavigation(app, "navigation-back")
        NavigationUITestConditions.route(app, markers: ["records-title"])
    }
}
