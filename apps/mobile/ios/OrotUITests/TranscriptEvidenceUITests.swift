import XCTest

final class TranscriptEvidenceUITests: OrotFailFastTestCase {
    // The standalone RecordingScreen keeps its saved rows, transcript editor and export inside the review scroller.
    private let reviewScrollID = "recording-review-scroll"
    @MainActor private var ownedSource: String?
    override func setUp() {
        super.setUp()
        continueAfterFailure = false
    }

    @MainActor
    func testNativeReviewHistoryPlaybackAndDeleteConfirmation() throws {
        try verifyTightTranscriptViewport()
        let app = XCUIApplication()
        app.launchArguments = ["-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "transcript-evidence", "-OROT_TEST_EXPORT_OBSERVATION", "YES"]
        addTeardownBlock { @MainActor in
            guard let source = self.ownedSource else { return }
            app.terminate()
            app.launchArguments = ["-OROT_TEST_PROFILE", "speech", "-OROT_TRANSCRIPTION_PROBE_MODE", "transcript-evidence", "-OROT_TEST_TRANSCRIPT_CLEANUP_ID", source]
            app.launch()
            UITestConditions.value(UITestConditions.element(app, "transcript-evidence-setup-status"), equals: "cleaned", rejectingLabelPrefix: "failed")
            app.terminate()
        }
        app.launch()
        defer { app.terminate() }
        value(app, "transcript-evidence-setup-status", "ready")
        let source = UITestConditions.text(element(app, "transcript-evidence-source-id"))
        ownedSource = source
        XCTAssertNotNil(UUID(uuidString: source))
        tap(app, "recording-details-\(source)")
        tap(app, "transcript-create")
        let original = text(app, "transcript-text-0")
        XCTAssertFalse(original.isEmpty)
        // Generated text is unreviewed: the UI shows its machine origin and clinician status without a review badge.
        XCTAssertFalse(element(app, "transcript-review-0").exists)
        XCTAssertEqual(text(app, "transcript-origin-0"), "기계 전사")
        XCTAssertEqual(text(app, "transcript-clinician-verification-0"), "의료진 확인 기록 없음")
        XCTAssertFalse(element(app, "transcript-engine-0").exists)
        XCTAssertFalse(element(app, "transcript-runtime-0").exists)
        XCTAssertEqual(text(app, "transcript-range-0"), "00:00.250–00:01.801")
        tap(app, "transcript-play-0")
        let playback = element(app, "transcript-evidence-playback-result")
        XCTAssertTrue(playback.waitForAppearance())
        let data = try XCTUnwrap(UITestConditions.text(playback).data(using: .utf8))
        let report = try JSONDecoder().decode(TranscriptPlaybackReport.self, from: data)
        XCTAssertEqual(report.startMs, 250)
        XCTAssertEqual(report.endMs, 1801)
        XCTAssertLessThanOrEqual(abs(report.actualStartMs - 250), 50)
        XCTAssertEqual(report.completion, "completed")
        XCTAssertEqual(report.actualEndMs, 1801)

        tap(app, "transcript-edit-0")
        let input = FormUITestConditions.multilineInput(app, identifier: "transcript-input-0")
        let correction = "사용자가 확인한 전사 수정"
        // Exercise native keyboard editing and exact value readback through the real transcript input.
        FormUITestConditions.replace(input, with: correction, in: app, scrollID: reviewScrollID)
        // Reveal beside the active editor so a keyboard-covered Save scrolls the form, not the text view.
        let save = element(app, "transcript-save-0")
        FormUITestConditions.reveal(save, in: app, scrollID: reviewScrollID, avoiding: input)
        save.tap()
        value(app, "transcript-evidence-correction-status", "saved")
        XCTAssertEqual(text(app, "transcript-text-0"), correction)
        let history = text(app, "transcript-history-0-1", upward: true)
        XCTAssertTrue(history.contains("이전 버전 1:"))
        XCTAssertTrue(history.contains(original))
        XCTAssertEqual(text(app, "transcript-review-0", upward: true), "수정됐어요. 다시 확인해 주세요.")
        XCTAssertTrue(text(app, "transcript-stale-artifacts", upward: true).contains("1개"))
        // The real share receives the corrected revision and cancellation preserves the selected source.
        try RecordingFixtureUITestConditions.dismissNativeTranscriptShare(app) {
            tap(app, "recording-export-transcript")
        }
        let shared = element(app, "transcript-evidence-shared-text")
        XCTAssertTrue(UITestConditions.text(shared).contains(correction))
        XCTAssertFalse(UITestConditions.text(shared).contains(original))
        XCTAssertEqual(text(app, "transcript-text-0"), correction)
        XCTAssertTrue(element(app, "recording-library-item-\(source)").exists)
        value(app, "recording-export-status", "내보내기를 취소했어요.")
        // Full memory/vector invalidation and new-process readback belong to RecordingPersistenceIntegrationTests.
        tap(app, "recording-detail-delete", upward: true)
        let confirmation = app.alerts["녹음을 삭제할까요?"]
        XCTAssertTrue(confirmation.waitForAppearance())
        confirmation.buttons["취소"].tap()
        XCTAssertTrue(element(app, "recording-library-item-\(source)").exists)
        tap(app, "recording-detail-delete", upward: true)
        XCTAssertTrue(confirmation.waitForAppearance())
        confirmation.buttons["삭제"].tap()
        let absent = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element(app, "recording-library-item-\(source)"))
        XCTAssertEqual(UITestConditions.wait(for: [absent], on: [element(app, "recording-library-item-\(source)")]), .completed)
        ownedSource = nil
    }

    private func verifyTightTranscriptViewport() throws {
        let app = CGRect(x: 0, y: 0, width: 402, height: 874)
        let viewport = CGRect(x: 12, y: 438, width: 378, height: 108)
        let geometry = try XCTUnwrap(FormScrollGeometry(application: app, scroll: viewport, keyboard: nil))
        // The retained native run alternated between these two frames after 30-point drags.
        for y in [435.1666463216145, 455.16664632161456] {
            let input = CGRect(x: 39.5, y: y, width: 323, height: 93)
            XCTAssertFalse(geometry.contains(input))
            let drag = try XCTUnwrap(geometry.gesture(target: input, towardTop: false, horizontalPosition: 0.96))
            let travel = drag.end.dy - drag.start.dy
            XCTAssertTrue(viewport.contains(CGPoint(x: drag.start.dx, y: drag.start.dy)))
            XCTAssertTrue(viewport.contains(CGPoint(x: drag.end.dx, y: drag.end.dy)))
            let observedScroll = travel > 0 ? travel - 10 : travel + 10
            XCTAssertTrue(geometry.contains(input.offsetBy(dx: 0, dy: observedScroll)))
        }
    }

    @MainActor
    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        // Recording rows expose a real button role; avoid scanning every node type for that action.
        if id.hasPrefix("recording-details-") {
            return app.buttons.matching(identifier: id).firstMatch
        }
        return UITestConditions.element(app, id)
    }

    @MainActor
    private func reveal(_ app: XCUIApplication, _ id: String, upward: Bool = false) -> XCUIElement {
        let target = element(app, id)
        // Use the measured scroll/keyboard viewport and app-anchored gestures shared by native form tests.
        // Visibility, hit testing and the final native tap remain required after scrolling.
        FormUITestConditions.reveal(target, in: app, scrollID: reviewScrollID, towardTop: upward)
        return target
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ id: String, upward: Bool = false) {
        reveal(app, id, upward: upward).tap()
    }

    @MainActor
    private func text(_ app: XCUIApplication, _ id: String, upward: Bool = false) -> String {
        UITestConditions.text(reveal(app, id, upward: upward))
    }

    @MainActor
    private func value(_ app: XCUIApplication, _ id: String, _ expected: String) {
        UITestConditions.value(element(app, id), equals: expected, rejectingLabelPrefix: "failed")
    }
}

/// Decode numeric playback evidence strictly while retaining the native string completion reason.
/// Missing or nonnumeric clocks must fail rather than disappearing in a heterogeneous dictionary cast.
struct TranscriptPlaybackReport: Decodable {
    let startMs: Double
    let endMs: Double
    let actualStartMs: Double
    let actualEndMs: Double
    let completion: String
}
